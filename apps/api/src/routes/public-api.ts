import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { config } from "../config.js";
import { enterTenantScope, withTx, type Db } from "../db.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { hitShared } from "../rate-limit-shared.js";
import { hashKey, KEY_FORMAT, type Scope } from "../services/api-keys.js";
import { checkEndpointUrl, emit, EVENTS } from "../services/automation.js";
import { createInbound, createOrder } from "../services/intake.js";
import { release } from "../services/ledger.js";
import { AddressSchema } from "./shipments.js";
import { ediInboundHandler, ediOutboxRoutes } from "./edi.js";
import { openApi } from "./openapi.js";

interface ApiKey { id: string; tenantId: string; name: string; scopes: string[]; siteId: string | null }
declare module "fastify" { interface FastifyRequest { apiKey: ApiKey | null } }

const Id = z.string().uuid();
const Sku = z.string().trim().min(1).max(140);
const Limit = z.coerce.number().int().min(1).max(200).default(50);
const PUBLIC_EVENTS = EVENTS.filter((e) => e !== "test");

export interface PublicApiOptions { requestsPerMinute?: number; lookup?: (host: string) => Promise<string[]> }

export function publicApiRoutes(app: FastifyInstance, db: Db, opts: PublicApiOptions = {}) {
  app.register(async (v1) => {
    v1.decorateRequest("apiKey", null);
    // EDIFACT arrives as plain text.
    v1.addContentTypeParser(["application/edifact", "text/edifact", "application/edi-edifact", "text/plain"], { parseAs: "string", bodyLimit: 2_000_000 }, (_req, body, done) => done(null, body));

    v1.addHook("onRequest", async (req, reply) => {
      if (req.url.split("?")[0] === "/v1/openapi.json") return;
      const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "");
      if (!m || !KEY_FORMAT.test(m[1])) throw new HttpError(401, "bad_key", "Send your API key as: Authorization: Bearer stk_live_...");
      const row = (await db.query("SELECT * FROM auth_api_key($1)", [hashKey(m[1])])).rows[0] as
        { id: string; tenant_id: string; name: string; scopes: string[]; site_id: string | null; expires_at: Date | null; revoked_at: Date | null } | undefined;
      if (!row) throw new HttpError(401, "bad_key", "This API key is not valid.");
      if (row.revoked_at) throw new HttpError(401, "key_revoked", "This API key has been revoked.");
      if (row.expires_at && row.expires_at.getTime() <= Date.now()) throw new HttpError(401, "key_expired", "This API key has expired.");
      const wait = await hitShared(db, `key:${row.id}`, opts.requestsPerMinute ?? config.apiKeyRequestsPerMinute, 60_000);
      reply.header("x-ratelimit-limit", String(opts.requestsPerMinute ?? config.apiKeyRequestsPerMinute));
      if (wait) { reply.header("retry-after", String(wait)); throw new HttpError(429, "rate_limited", `Too many requests for this key. Try again in ${wait} seconds.`); }
      req.apiKey = { id: row.id, tenantId: row.tenant_id, name: row.name, scopes: row.scopes, siteId: row.site_id };
    });
    v1.addHook("preHandler", (req, _reply, done) => {
      if (!req.apiKey) return done();
      const k = req.apiKey;
      enterTenantScope(k.tenantId, () => {
        // Last use is recorded at most once a minute per key.
        db.query("UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')", [k.id]).then(() => done(), () => done());
      });
    });

    const need = (req: FastifyRequest, scope: Scope) => {
      const k = req.apiKey!;
      if (!k.scopes.includes(scope)) throw new HttpError(403, "insufficient_scope", `This API key lacks the ${scope} scope.`);
      return k;
    };
    /** The site a call works in: the key's own, else the `site` (code or id) given, else the company's only site. */
    const siteOf = async (k: ApiKey, given?: string) => {
      const rows = (await db.query<{ id: string; code: string }>("SELECT id, code FROM sites WHERE tenant_id = $1 ORDER BY code", [k.tenantId])).rows;
      let found = k.siteId ? rows.find((s) => s.id === k.siteId) : given ? rows.find((s) => s.code === given || s.id === given) : rows.length === 1 ? rows[0] : undefined;
      if (k.siteId && given && given !== found?.code && given !== found?.id) found = undefined;
      if (!found) throw new HttpError(422, "site_required", given || k.siteId ? "That site is not available to this key." : `Say which site: add ?site=<code> (${rows.map((s) => s.code).join(", ")}).`);
      return found.id;
    };

    /** Runs `work` once per Idempotency-Key: a retry with the same key and body gets the first answer; the same key with another body is refused. */
    const once = async (req: FastifyRequest, reply: FastifyReply, work: () => Promise<{ status: number; body: unknown }>) => {
      const key = req.headers["idempotency-key"];
      if (key === undefined) { const r = await work(); return reply.code(r.status).send(r.body); }
      if (typeof key !== "string" || key.length < 8 || key.length > 80) throw new HttpError(400, "bad_idempotency_key", "Idempotency-Key must be 8 to 80 characters.");
      const k = req.apiKey!;
      const hash = createHash("sha256").update(req.method + req.url + JSON.stringify(req.body ?? null)).digest("hex");
      await db.query("DELETE FROM api_idempotency WHERE key_id = $1 AND created_at < now() - interval '48 hours'", [k.id]);
      const seen = (await db.query("SELECT request_hash, status_code, response FROM api_idempotency WHERE key_id = $1 AND idem_key = $2", [k.id, key])).rows[0];
      if (seen) {
        if (seen.request_hash !== hash) throw new HttpError(422, "idempotency_mismatch", "This Idempotency-Key was already used with a different request.");
        return reply.header("idempotent-replayed", "true").code(seen.status_code).send(seen.response);
      }
      const r = await work();
      await db.query("INSERT INTO api_idempotency(tenant_id, key_id, idem_key, request_hash, status_code, response) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING", [k.tenantId, k.id, key, hash, r.status, JSON.stringify(r.body)]);
      return reply.code(r.status).send(r.body);
    };

    v1.get("/v1/openapi.json", async () => openApi(PUBLIC_EVENTS));

    v1.get("/v1/me", async (req) => {
      const k = req.apiKey!;
      const sites = (await db.query("SELECT id, code, name FROM sites WHERE tenant_id = $1 AND ($2::uuid IS NULL OR id = $2) ORDER BY code", [k.tenantId, k.siteId])).rows;
      return { key: { id: k.id, name: k.name, scopes: k.scopes }, sites };
    });

    // ---- products ----
    const productCols = `p.sku, p.name, p.barcode AS gtin, p.uom, p.units_per_case AS "unitsPerCase", p.weight_kg AS "weightKg", p.unit_price AS "unitPrice", p.status, p.owner AS client, p.updated_at AS "updatedAt"`;
    v1.get("/v1/products", async (req) => {
      const k = need(req, "products:read");
      const q = z.object({ limit: Limit, after: Sku.optional(), q: z.string().trim().max(60).optional() }).parse(req.query);
      const args: unknown[] = [k.tenantId];
      const where = ["p.tenant_id = $1"];
      if (q.after) { args.push(q.after); where.push(`p.sku > $${args.length}`); }
      if (q.q) { args.push(q.q.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`) + "%"); where.push(`(lower(p.sku) LIKE $${args.length} OR lower(p.name) LIKE $${args.length})`); }
      const rows = (await db.query(`SELECT ${productCols} FROM products p WHERE ${where.join(" AND ")} ORDER BY p.sku LIMIT ${q.limit + 1}`, args)).rows;
      const more = rows.length > q.limit;
      const data = more ? rows.slice(0, q.limit) : rows;
      return { data, nextAfter: more ? data[data.length - 1].sku : null };
    });
    v1.get("/v1/products/:sku", async (req) => {
      const k = need(req, "products:read");
      const { sku } = z.object({ sku: Sku }).parse(req.params);
      const p = (await db.query(`SELECT ${productCols} FROM products p WHERE p.tenant_id = $1 AND p.sku = $2`, [k.tenantId, sku])).rows[0];
      if (!p) throw notFound("Product");
      return p;
    });
    const ProductBody = z.object({
      name: z.string().trim().min(1).max(200), gtin: z.string().regex(/^\d{8,14}$/).nullable().optional(),
      unitPrice: z.number().min(0).max(1e7).optional(), weightKg: z.number().min(0).max(100000).optional(),
      client: z.string().trim().max(200).optional(),
    }).strict();
    /** Creates or updates a product by SKU, so a customer's own catalogue can stay in step. */
    v1.put("/v1/products/:sku", async (req, reply) => {
      const k = need(req, "products:write");
      const { sku } = z.object({ sku: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/) }).parse(req.params);
      const b = ProductBody.parse(req.body);
      try {
        const r = (await withTx(db, async (tx) => {
          // A GTIN names one product: EDI orders find products by it.
          if (b.gtin && (await tx.query("SELECT 1 FROM products WHERE tenant_id = $1 AND barcode = $2 AND sku <> $3", [k.tenantId, b.gtin, sku])).rowCount) throw conflict("duplicate_gtin", "Another product already uses that GTIN.");
          const row = (await tx.query(
            `INSERT INTO products(tenant_id, sku, name, barcode, unit_price, weight_kg, owner) VALUES ($1,$2,$3,$4,COALESCE($5::numeric,0),COALESCE($6::numeric,0),COALESCE($7::text,''))
             ON CONFLICT (tenant_id, sku) DO UPDATE SET name = excluded.name, barcode = CASE WHEN $8::boolean THEN excluded.barcode ELSE products.barcode END,
               unit_price = COALESCE($5::numeric, products.unit_price), weight_kg = COALESCE($6::numeric, products.weight_kg), owner = COALESCE($7::text, products.owner), updated_at = now()
             RETURNING (xmax = 0) AS created`,
            [k.tenantId, sku, b.name, b.gtin ?? null, b.unitPrice ?? null, b.weightKg ?? null, b.client ?? null, b.gtin !== undefined])).rows[0];
          await audit(tx, { tenantId: k.tenantId, action: row.created ? "product.created" : "product.updated", entity: sku, details: { source: `api:${k.name}` } });
          return row.created as boolean;
        }));
        return reply.code(r ? 201 : 200).send({ sku, created: r });
      } catch (e) {
        if ((e as { code?: string }).code === "23505") throw conflict("duplicate_gtin", "Another product already uses that GTIN.");
        throw e;
      }
    });

    // ---- stock ----
    v1.get("/v1/inventory", async (req) => {
      const k = need(req, "stock:read");
      const q = z.object({ site: z.string().max(60).optional(), sku: Sku.optional(), limit: Limit, after: Sku.optional() }).parse(req.query);
      const siteId = await siteOf(k, q.site);
      const args: unknown[] = [k.tenantId, siteId];
      const where = ["i.tenant_id = $1", "i.site_id = $2"];
      if (q.sku) { args.push(q.sku); where.push(`p.sku = $${args.length}`); }
      if (q.after) { args.push(q.after); where.push(`p.sku > $${args.length}`); }
      const rows = (await db.query(
        `SELECT p.sku, p.name, sum(i.total)::int AS "onHand", sum(i.reserved)::int AS reserved,
                sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL)::int AS available,
                coalesce(sum(i.total) FILTER (WHERE i.hold IS NOT NULL), 0)::int AS "onHold"
           FROM inventory i JOIN products p ON p.id = i.product_id WHERE ${where.join(" AND ")} GROUP BY p.sku, p.name ORDER BY p.sku LIMIT ${q.limit + 1}`, args)).rows;
      const more = rows.length > q.limit;
      const data = (more ? rows.slice(0, q.limit) : rows).map((r) => ({ ...r, available: r.available ?? 0 }));
      return { data, nextAfter: more ? data[data.length - 1].sku : null };
    });

    // ---- orders ----
    const OrderBody = z.object({
      number: z.string().trim().min(1).max(40),
      customer: z.string().trim().max(120).default(""),
      carrier: z.string().trim().max(60).default(""),
      shipTo: AddressSchema.optional(),
      lines: z.array(z.object({ sku: Sku.optional(), gtin: z.string().regex(/^\d{8,14}$/).optional(), quantity: z.number().int().min(1).max(1_000_000) }).strict()
        .refine((l) => l.sku || l.gtin, "A line needs sku or gtin")).min(1).max(500),
    }).strict();
    const orderSelect = `SELECT o.number, o.customer, o.status, o.priority, o.carrier, o.created_at AS "createdAt", o.shipped_at AS "shippedAt", o.ship_to AS "shipTo",
        to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt", o.id,
        (SELECT json_agg(json_build_object('sku', p.sku, 'name', p.name, 'quantity', l.quantity) ORDER BY p.sku) FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = o.id) AS lines
        FROM orders o`;
    v1.get("/v1/orders", async (req) => {
      const k = need(req, "orders:read");
      const q = z.object({ site: z.string().max(60).optional(), status: z.enum(["new", "allocated", "picked", "shipped", "cancelled", "open"]).optional(), limit: Limit, cursor: z.string().regex(/^[^|]+\|[0-9a-f-]{36}$/).optional() }).parse(req.query);
      const siteId = await siteOf(k, q.site);
      const args: unknown[] = [k.tenantId, siteId];
      const where = ["o.tenant_id = $1", "o.site_id = $2"];
      if (q.status === "open") where.push("o.status IN ('new','allocated','picked')"); else if (q.status) { args.push(q.status); where.push(`o.status = $${args.length}`); }
      if (q.cursor) { const [at, id] = q.cursor.split("|"); args.push(at, id); where.push(`(o.created_at, o.id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`); }
      const rows = (await db.query(`${orderSelect} WHERE ${where.join(" AND ")} ORDER BY o.created_at DESC, o.id DESC LIMIT ${q.limit + 1}`, args)).rows;
      const more = rows.length > q.limit;
      const page = more ? rows.slice(0, q.limit) : rows;
      const last = page[page.length - 1];
      return { data: page.map(({ cursorAt: _c, id: _i, ...o }) => o), nextCursor: more && last ? `${last.cursorAt}|${last.id}` : null };
    });
    v1.get("/v1/orders/:number", async (req) => {
      const k = need(req, "orders:read");
      const { number } = z.object({ number: z.string().max(40) }).parse(req.params);
      const o = (await db.query(`${orderSelect} WHERE o.tenant_id = $1 AND o.number = $2`, [k.tenantId, number])).rows[0];
      if (!o) throw notFound("Order");
      const { cursorAt: _c, id: _i, ...out } = o;
      return out;
    });
    v1.post("/v1/orders", async (req, reply) => {
      const k = need(req, "orders:write");
      const b = OrderBody.parse(req.body);
      const siteId = await siteOf(k, z.object({ site: z.string().max(60).optional() }).parse(req.query).site);
      return once(req, reply, async () => {
        await withTx(db, (tx) => createOrder(tx, { tenantId: k.tenantId, label: `api:${k.name}` }, { siteId, ...b }));
        return { status: 201, body: { number: b.number, status: "new" } };
      });
    });
    v1.post("/v1/orders/:number/cancel", async (req) => {
      const k = need(req, "orders:write");
      const { number } = z.object({ number: z.string().max(40) }).parse(req.params);
      return withTx(db, async (tx) => {
        const o = (await tx.query("SELECT id, status FROM orders WHERE tenant_id = $1 AND number = $2 FOR UPDATE", [k.tenantId, number])).rows[0];
        if (!o) throw notFound("Order");
        if (!["new", "allocated", "picked"].includes(o.status)) throw conflict("wrong_status", `The order is ${o.status}; only new, allocated or picked orders can be cancelled.`);
        if ((await tx.query("SELECT 1 FROM reservations r JOIN order_lines l ON l.id = r.order_line_id WHERE l.order_id = $1 AND r.picked_qty > 0 LIMIT 1", [o.id])).rowCount) throw conflict("picking_started", "Picking has started on this order.");
        const rs = (await tx.query("SELECT r.quantity, r.inventory_id FROM reservations r JOIN order_lines l ON l.id = r.order_line_id WHERE l.order_id = $1 ORDER BY r.inventory_id", [o.id])).rows;
        for (const r of rs) await release(tx, { tenantId: k.tenantId, inventoryId: r.inventory_id, quantity: r.quantity });
        await tx.query("DELETE FROM reservations WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = $1)", [o.id]);
        await tx.query("DELETE FROM pick_tasks WHERE order_id = $1", [o.id]);
        await tx.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [o.id]);
        await audit(tx, { tenantId: k.tenantId, action: "order.cancelled", entity: number, details: { source: `api:${k.name}` } });
        await emit(tx, k.tenantId, "order.cancelled", { order: number });
        return { number, status: "cancelled" };
      });
    });

    // ---- shipments and tracking ----
    const shipmentSelect = `SELECT s.number, o.number AS "orderNumber", s.carrier, s.service, s.status, s.tracking_status AS "trackingStatus", s.created_at AS "createdAt",
        (SELECT json_agg(json_build_object('carton', c.carton_code, 'tracking', c.tracking, 'weightKg', c.weight_kg) ORDER BY c.carton_code) FROM shipment_cartons c WHERE c.shipment_id = s.id) AS cartons
        FROM shipments s JOIN orders o ON o.id = s.order_id`;
    v1.get("/v1/shipments", async (req) => {
      const k = need(req, "shipments:read");
      const q = z.object({ site: z.string().max(60).optional(), order: z.string().max(40).optional(), limit: Limit }).parse(req.query);
      const siteId = await siteOf(k, q.site);
      const args: unknown[] = [k.tenantId, siteId];
      let extra = "";
      if (q.order) { args.push(q.order); extra = ` AND o.number = $${args.length}`; }
      return { data: (await db.query(`${shipmentSelect} WHERE s.tenant_id = $1 AND s.site_id = $2${extra} ORDER BY s.created_at DESC LIMIT ${q.limit}`, args)).rows };
    });
    v1.get("/v1/shipments/:number", async (req) => {
      const k = need(req, "shipments:read");
      const { number } = z.object({ number: z.string().max(40) }).parse(req.params);
      const r = (await db.query(`${shipmentSelect} WHERE s.tenant_id = $1 AND s.number = $2`, [k.tenantId, number])).rows[0];
      if (!r) throw notFound("Shipment");
      return r;
    });
    v1.get("/v1/shipments/:number/events", async (req) => {
      const k = need(req, "shipments:read");
      const { number } = z.object({ number: z.string().max(40) }).parse(req.params);
      const s = (await db.query("SELECT id FROM shipments WHERE tenant_id = $1 AND number = $2", [k.tenantId, number])).rows[0];
      if (!s) throw notFound("Shipment");
      return { data: (await db.query(`SELECT tracking, status, description, occurred_at AS "occurredAt" FROM tracking_events WHERE shipment_id = $1 ORDER BY occurred_at DESC LIMIT 200`, [s.id])).rows };
    });

    // ---- inbound (advance shipping notices) ----
    v1.get("/v1/inbound", async (req) => {
      const k = need(req, "inbound:read");
      const q = z.object({ site: z.string().max(60).optional(), limit: Limit }).parse(req.query);
      const siteId = await siteOf(k, q.site);
      const rows = (await db.query(
        `SELECT o.number, o.po_number AS "poNumber", o.supplier, o.status, o.expected_at AS "expectedAt",
           (SELECT json_agg(json_build_object('sku', p.sku, 'expected', l.expected_qty, 'received', l.received_qty) ORDER BY p.sku) FROM inbound_lines l JOIN products p ON p.id = l.product_id WHERE l.inbound_id = o.id) AS lines
           FROM inbound_orders o WHERE o.tenant_id = $1 AND o.site_id = $2 ORDER BY o.created_at DESC LIMIT ${q.limit}`, [k.tenantId, siteId])).rows;
      return { data: rows };
    });
    v1.post("/v1/inbound", async (req, reply) => {
      const k = need(req, "inbound:write");
      const b = z.object({
        number: z.string().trim().min(1).max(40), poNumber: z.string().trim().max(40).default(""), supplier: z.string().trim().max(120).default(""), expectedAt: z.coerce.date().optional(),
        lines: z.array(z.object({ sku: Sku.optional(), gtin: z.string().regex(/^\d{8,14}$/).optional(), quantity: z.number().int().min(1).max(1_000_000) }).strict().refine((l) => l.sku || l.gtin, "A line needs sku or gtin")).min(1).max(500),
      }).strict().parse(req.body);
      const siteId = await siteOf(k, z.object({ site: z.string().max(60).optional() }).parse(req.query).site);
      return once(req, reply, async () => {
        await withTx(db, (tx) => createInbound(tx, { tenantId: k.tenantId, label: `api:${k.name}` }, { siteId, ...b }));
        return { status: 201, body: { number: b.number, status: "expected" } };
      });
    });

    // ---- webhooks ----
    v1.get("/v1/webhooks", async (req) => {
      const k = need(req, "webhooks:manage");
      const rows = (await db.query(`SELECT id, name, url, events, active, created_at AS "createdAt" FROM automation_endpoints WHERE tenant_id = $1 AND kind = 'generic' AND name LIKE 'api:%' ORDER BY name`, [k.tenantId])).rows;
      return { data: rows.map((r) => ({ ...r, name: String(r.name).slice(4) })), events: PUBLIC_EVENTS };
    });
    /** The signing secret is returned once. Deliveries carry X-Stokka-Signature = sha256=HMAC("<timestamp>.<body>"). */
    v1.post("/v1/webhooks", async (req, reply) => {
      const k = need(req, "webhooks:manage");
      const b = z.object({ name: z.string().trim().min(1).max(70), url: z.string().trim().max(500), events: z.array(z.enum(PUBLIC_EVENTS as [string, ...string[]])).min(1).max(PUBLIC_EVENTS.length) }).strict().parse(req.body);
      const problem = await checkEndpointUrl(b.url, opts.lookup);
      if (problem) throw new HttpError(422, "bad_url", problem);
      const secret = randomBytes(32).toString("base64url");
      try {
        const id = (await db.query(
          "INSERT INTO automation_endpoints(tenant_id, name, kind, url, secret, inbound_key_hash, events) VALUES ($1,$2,'generic',$3,$4,$5,$6) RETURNING id",
          [k.tenantId, `api:${b.name}`, b.url, secret, hashKey(randomBytes(32).toString("base64url")), b.events])).rows[0].id as string;
        await audit(db, { tenantId: k.tenantId, action: "automation.endpoint.created", entity: b.name, details: { source: `api:${k.name}` } });
        return reply.code(201).send({ id, secret, events: b.events });
      } catch (e) {
        if ((e as { code?: string }).code === "23505") throw conflict("name_taken", "A webhook with that name already exists.");
        throw e;
      }
    });
    v1.delete("/v1/webhooks/:id", async (req) => {
      const k = need(req, "webhooks:manage");
      const { id } = z.object({ id: Id }).parse(req.params);
      if (!(await db.query("DELETE FROM automation_endpoints WHERE id = $1 AND tenant_id = $2 AND name LIKE 'api:%'", [id, k.tenantId])).rowCount) throw notFound("Webhook");
      return { ok: true };
    });

    // ---- EDI over HTTPS ----
    v1.post("/v1/edi/messages", async (req, reply) => {
      const k = need(req, "edi:write");
      if (typeof req.body !== "string") throw new HttpError(415, "edi_content_type", "Send the EDIFACT interchange as the request body with Content-Type: application/edifact (or text/plain).");
      const r = await ediInboundHandler(db, k.tenantId, req.body, `api:${k.name}`);
      return reply.code(r.duplicate ? 200 : 201).send(r);
    });
    ediOutboxRoutes(v1, db, need);
  });
}
