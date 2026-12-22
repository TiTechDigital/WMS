import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { runAsTenant, withTx, type Db } from "../db.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { requirePermission, requireSite, requireStepUp } from "../plugins/auth.js";
import { checkEndpointUrl } from "../services/automation.js";
import { postMovement } from "../services/ledger.js";

const route = "/integrations/titecherp/orders";
const OrderNumber = z.string().regex(/^TT-[a-f0-9]{32}$/);
const NewOrder = z.object({
  number: OrderNumber,
  customer: z.string().trim().min(1).max(120),
  lines: z.array(z.object({
    sku: z.string().trim().min(1).max(140),
    quantity: z.number().int().min(1).max(1_000_000),
  }).strict()).min(1).max(500),
}).strict().refine((order) => new Set(order.lines.map((line) => line.sku)).size === order.lines.length);
const ReceiptNumber = z.string().regex(/^TR-[a-f0-9]{32}$/);
const NewReceipt = z.object({
  number: ReceiptNumber,
  supplier: z.string().trim().max(120).default(""),
  poNumber: z.string().trim().max(40).default(""),
  lines: z.array(z.object({
    sku: z.string().trim().min(1).max(140),
    quantity: z.number().int().min(1).max(1_000_000),
  }).strict()).min(1).max(500),
}).strict().refine((receipt) => new Set(receipt.lines.map((line) => line.sku)).size === receipt.lines.length);
const CounterSaleNumber = z.string().regex(/^TP-[a-f0-9]{32}$/);
const NewCounterSale = z.object({
  number: CounterSaleNumber,
  lines: z.array(z.object({
    sku: z.string().trim().min(1).max(140),
    quantity: z.number().int().min(1).max(1_000_000),
  }).strict()).min(1).max(500),
}).strict().refine((sale) => new Set(sale.lines.map((line) => line.sku)).size === sale.lines.length);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const Sku = z.string().trim().min(1).max(140);
// Pairing only ever sends the browser back to, and posts shipments to, these two TiTechERP addresses.
const PAIR_RETURN_PATH = "/api/method/erpnext.erpnext_integrations.stokka.finish_pairing";
const PAIR_CALLBACK_PATH = "/api/method/erpnext.erpnext_integrations.stokka.shipment_webhook";
const PAIR_MINUTES = 5;
const httpsUrl = (value: string, path: string) => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname === path ? url : null;
};

async function connection(db: Db, req: FastifyRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "");
  if (!match) throw new HttpError(401, "bad_key", "An integration credential is required.");
  const found = (await db.query<{ id: string; tenant_id: string; site_id: string }>(
    "SELECT * FROM auth_titecherp_connection($1)", [digest(match[1])],
  )).rows[0];
  if (!found || req.headers["x-titecherp-connection"] !== found.id) {
    throw new HttpError(401, "bad_key", "The integration credential is invalid.");
  }
  return { id: found.id, tenantId: found.tenant_id, siteId: found.site_id };
}

/** Creates (or re-pairs) a connection and returns its credentials, which exist in readable form only in this return value. */
async function pairConnection(
  db: Db,
  input: { tenantId: string; userId: string | null; siteId: string; erpName: string; callbackUrl?: string },
) {
  const token = randomBytes(32).toString("base64url");
  const webhookSecret = input.callbackUrl ? randomBytes(32).toString("base64url") : null;
  const id = await withTx(db, async (tx) => {
    // Pair again to rotate credentials. Keep this connection's order history.
    const result = await tx.query(
      `INSERT INTO titecherp_connections(tenant_id, site_id, erp_name, token_hash)
       VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, site_id, erp_name)
       DO UPDATE SET token_hash = excluded.token_hash, active = true RETURNING id, endpoint_id`,
      [input.tenantId, input.siteId, input.erpName, digest(token)],
    );
    const row = result.rows[0];
    if (row.endpoint_id) {
      await tx.query("UPDATE automation_endpoints SET active = false WHERE id = $1", [row.endpoint_id]);
    }
    let endpointId = null;
    if (webhookSecret) {
      const endpoint = await tx.query(
        `INSERT INTO automation_endpoints(tenant_id, name, kind, url, secret, inbound_key_hash, created_by)
         VALUES ($1,$2,'generic',$3,$4,$5,$6) RETURNING id`,
        [input.tenantId, `TiTechERP ${randomBytes(12).toString("hex")}`, input.callbackUrl,
          webhookSecret, digest(randomBytes(32).toString("base64url")), input.userId],
      );
      endpointId = endpoint.rows[0].id;
    }
    await tx.query("UPDATE titecherp_connections SET endpoint_id = $1 WHERE id = $2", [endpointId, row.id]);
    await audit(tx, { tenantId: input.tenantId, userId: input.userId ?? undefined, action: "titecherp.connected", entity: row.id });
    return row.id as string;
  });
  return { id, token, webhookSecret };
}

export function titechErpRoutes(app: FastifyInstance, db: Db) {
  app.get("/integrations/titecherp/connections", async (req) => {
    const user = requirePermission(req, "settings.edit");
    const result = await db.query(
      `SELECT c.id, c.site_id AS "siteId", c.erp_name AS "erpName", c.active, e.url AS "callbackUrl"
       FROM titecherp_connections c LEFT JOIN automation_endpoints e ON e.id = c.endpoint_id
       WHERE c.tenant_id = $1 AND c.site_id = ANY($2::uuid[]) ORDER BY c.erp_name, c.site_id`,
      [user.tenantId, user.siteIds],
    );
    return { connections: result.rows };
  });

  app.post("/integrations/titecherp/connections", async (req, reply) => {
    const user = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const input = z.object({
      siteId: z.uuid(),
      erpName: z.string().trim().min(1).max(140),
      callbackUrl: z.url().max(500).optional(),
    }).strict().parse(req.body);
    requireSite(user, input.siteId);
    if (input.callbackUrl) {
      const url = new URL(input.callbackUrl);
      if (url.protocol !== "https:" || url.search || url.hash) {
        throw new HttpError(422, "bad_url", "Use an HTTPS callback without a query string.");
      }
      const problem = await checkEndpointUrl(input.callbackUrl);
      if (problem) throw new HttpError(422, "bad_url", problem);
    }
    const { id, token, webhookSecret } = await pairConnection(db, {
      tenantId: user.tenantId, userId: user.id, siteId: input.siteId, erpName: input.erpName, callbackUrl: input.callbackUrl,
    });
    return reply.header("cache-control", "no-store").code(201).send({ id, token, webhookSecret });
  });

  // Step 2 of one-click pairing: a signed-in admin approves the ERP's request. Nothing is created yet; the ERP server
  // redeems the one-time code below, and only then do credentials come into existence.
  app.post("/integrations/titecherp/pairings", async (req, reply) => {
    const user = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const input = z.object({
      siteId: z.uuid(),
      erpName: z.string().trim().min(1).max(140),
      returnUrl: z.string().max(500),
      callbackUrl: z.string().max(500),
      state: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/),
    }).strict().parse(req.body);
    requireSite(user, input.siteId);
    const back = httpsUrl(input.returnUrl, PAIR_RETURN_PATH);
    const hook = httpsUrl(input.callbackUrl, PAIR_CALLBACK_PATH);
    if (!back || !hook || back.origin !== hook.origin) {
      throw new HttpError(422, "bad_url", "This does not look like a TiTechERP connection request.");
    }
    const problem = await checkEndpointUrl(hook.href);
    if (problem) throw new HttpError(422, "bad_url", problem);
    const code = randomBytes(32).toString("base64url");
    await withTx(db, async (tx) => {
      await tx.query(
        `INSERT INTO titecherp_pairings(tenant_id, site_id, erp_name, callback_url, code_hash, created_by, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(mins => $7))`,
        [user.tenantId, input.siteId, input.erpName, hook.href, digest(code), user.id, PAIR_MINUTES],
      );
      await audit(tx, { tenantId: user.tenantId, userId: user.id, action: "titecherp.pairing_approved", entity: input.siteId });
    });
    back.search = new URLSearchParams({ code, state: input.state }).toString();
    return reply.header("cache-control", "no-store").code(201).send({ redirectUrl: back.href });
  });

  // Step 3: the ERP server (not the browser) exchanges the one-time code for its credentials.
  app.post("/integrations/titecherp/pair/redeem", async (req, reply) => {
    const input = z.object({
      code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      callback_origin: z.string().max(300),
    }).strict().parse(req.body);
    const refuse = () => new HttpError(401, "bad_code", "The connection code is invalid or has expired.");
    const row = (await db.query<{ tenant_id: string; site_id: string; erp_name: string; callback_url: string; created_by: string | null }>(
      "SELECT * FROM consume_titecherp_pairing($1)", [digest(input.code)],
    )).rows[0];
    if (!row) throw refuse();
    // The code is already burned: a wrong origin cannot be retried.
    if (new URL(row.callback_url).origin !== input.callback_origin) throw refuse();
    const credentials = await runAsTenant(row.tenant_id, () => pairConnection(db, {
      tenantId: row.tenant_id, userId: row.created_by, siteId: row.site_id, erpName: row.erp_name, callbackUrl: row.callback_url,
    }));
    return reply.header("cache-control", "no-store").send({
      connectionId: credentials.id, token: credentials.token, webhookSecret: credentials.webhookSecret,
    });
  });

  app.delete("/integrations/titecherp/connections/:id", async (req) => {
    const user = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    await withTx(db, async (tx) => {
      const row = (await tx.query(
        `UPDATE titecherp_connections SET active = false
         WHERE id = $1 AND tenant_id = $2 AND site_id = ANY($3::uuid[]) RETURNING endpoint_id`,
        [id, user.tenantId, user.siteIds],
      )).rows[0];
      if (!row) throw notFound("Connection");
      if (row.endpoint_id) await tx.query("UPDATE automation_endpoints SET active = false WHERE id = $1", [row.endpoint_id]);
      await audit(tx, { tenantId: user.tenantId, userId: user.id, action: "titecherp.disconnected", entity: id });
    });
    return { ok: true };
  });

  app.post("/integrations/titecherp/catalog", async (req) => {
    const { tenantId, siteId } = await connection(db, req);
    const { items } = z.object({ items: z.array(z.object({
      sku: Sku, name: z.string().trim().min(1).max(140), uom: z.string().trim().min(1).max(140),
    }).strict()).min(1).max(100) }).strict().parse(req.body);
    if (new Set(items.map((item) => item.sku)).size !== items.length) {
      throw conflict("duplicate_sku", "Each SKU must appear only once per catalog request.");
    }
    return runAsTenant(tenantId, () => withTx(db, async (tx) => {
      for (const item of [...items].sort((a, b) => a.sku < b.sku ? -1 : 1)) {
        const result = await tx.query(
          `INSERT INTO products(tenant_id, sku, name, uom) VALUES ($1,$2,$3,$4)
           ON CONFLICT (tenant_id, sku) DO UPDATE SET name = excluded.name, updated_at = now()
           WHERE products.owner = '' AND products.uom = excluded.uom RETURNING id`,
          [tenantId, item.sku, item.name, item.uom],
        );
        if (!result.rowCount) throw conflict("sku_conflict", `Check stock unit and ownership for SKU ${item.sku}.`);
      }
      const { rows } = await tx.query(
        `SELECT p.sku, p.uom, coalesce(sum(i.total),0)::bigint AS "onHand",
           coalesce(sum(i.reserved),0)::bigint AS reserved,
           coalesce(sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL),0)::bigint AS available
         FROM products p LEFT JOIN inventory i ON i.tenant_id = p.tenant_id AND i.product_id = p.id AND i.site_id = $2
         WHERE p.tenant_id = $1 AND p.sku = ANY($3::text[])
         GROUP BY p.id ORDER BY p.sku`, [tenantId, siteId, items.map((item) => item.sku)],
      );
      return { stock: rows };
    }));
  });


  // Goods in: the ERP has already received these goods; this makes Stokka's stock agree. One call = one received inbound order.
  // Safe to repeat: the same number with the same lines is a no-op, a different body under the same number is refused.
  app.post("/integrations/titecherp/receipts", async (req, reply) => {
    const { id: connectionId, tenantId, siteId } = await connection(db, req);
    const receipt = NewReceipt.parse(req.body);
    const lines = [...receipt.lines].sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0);
    const hash = digest(JSON.stringify({ supplier: receipt.supplier, poNumber: receipt.poNumber, lines }));
    const result = await runAsTenant(tenantId, () => withTx(db, async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO inbound_orders(tenant_id, site_id, number, po_number, supplier, status, titecherp_connection_id, titecherp_payload_hash)
         VALUES ($1,$2,$3,$4,$5,'received',$6,$7) ON CONFLICT (tenant_id, number) DO NOTHING RETURNING id`,
        [tenantId, siteId, receipt.number, receipt.poNumber, receipt.supplier, connectionId, hash],
      );
      if (!inserted.rowCount) {
        const existing = (await tx.query(
          "SELECT id, titecherp_payload_hash AS hash, titecherp_connection_id AS conn FROM inbound_orders WHERE tenant_id = $1 AND number = $2",
          [tenantId, receipt.number],
        )).rows[0];
        if (!existing || existing.conn !== connectionId || existing.hash !== hash) {
          throw conflict("receipt_conflict", "This receipt number is already in use or the receipt changed.");
        }
        return { id: existing.id as string, created: false };
      }
      const products = (await tx.query<{ id: string; sku: string }>(
        "SELECT id, sku FROM products WHERE tenant_id = $1 AND sku = ANY($2::text[])", [tenantId, lines.map((line) => line.sku)],
      )).rows;
      const bySku = new Map(products.map((product) => [product.sku, product.id]));
      // Receive into the receiving staging area; any other usable location if there is none. Never a dock door.
      const spot = (await tx.query<{ id: string }>(
        `SELECT id FROM locations WHERE tenant_id = $1 AND site_id = $2 AND status = 'active' AND type <> 'dock'
         ORDER BY (type = 'staging') DESC, code LIMIT 1`, [tenantId, siteId],
      )).rows[0];
      if (!spot) throw new HttpError(422, "no_location", "This Stokka warehouse has no active location to receive into.");
      const id = inserted.rows[0].id as string;
      for (const line of lines) {
        const productId = bySku.get(line.sku);
        if (!productId) throw new HttpError(422, "unknown_sku", `No Stokka product for SKU ${line.sku}.`);
        const lineId = (await tx.query(
          "INSERT INTO inbound_lines(tenant_id, inbound_id, product_id, expected_qty, received_qty) VALUES ($1,$2,$3,$4,$4) RETURNING id",
          [tenantId, id, productId, line.quantity],
        )).rows[0].id as string;
        await postMovement(tx, {
          tenantId, siteId, productId, locationId: spot.id, delta: line.quantity, reason: "Receipt", ref: receipt.number,
          idempotencyKey: `titecherp:${connectionId}:${receipt.number}:${lineId}`,
        });
      }
      await audit(tx, { tenantId, action: "inbound.received", entity: receipt.number, details: { source: "titecherp", lines: lines.length } });
      return { id, created: true };
    }));
    return reply.code(result.created ? 201 : 200).send({ id: result.id, number: receipt.number, status: "received" });
  });

  // Counter sale: the till already handed the goods over, so this only makes Stokka's stock agree. Units reserved for
  // orders are never taken. If the free stock is short, the free part is booked and the rest is reported as a shortfall
  // (the sale cannot be undone), for the warehouse to resolve with a count. Safe to repeat: same number and lines is a
  // no-op that returns the first answer; the same number with other lines is refused.
  app.post("/integrations/titecherp/counter-sales", async (req, reply) => {
    const { id: connectionId, tenantId, siteId } = await connection(db, req);
    const sale = NewCounterSale.parse(req.body);
    const lines = [...sale.lines].sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0);
    const hash = digest(JSON.stringify(lines));
    const result = await runAsTenant(tenantId, () => withTx(db, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${tenantId}:counter-sale:${sale.number}`]);
      const prev = (await tx.query(
        "SELECT details FROM audit_log WHERE tenant_id = $1 AND action = 'titecherp.counter_sale' AND entity = $2 ORDER BY id LIMIT 1",
        [tenantId, sale.number],
      )).rows[0];
      if (prev) {
        if (prev.details.hash !== hash || prev.details.connection !== connectionId) {
          throw conflict("counter_sale_conflict", "This sale number is already in use or the sale changed.");
        }
        return { created: false, lines: prev.details.lines as { sku: string; requested: number; applied: number }[] };
      }
      const products = (await tx.query<{ id: string; sku: string }>(
        "SELECT id, sku FROM products WHERE tenant_id = $1 AND sku = ANY($2::text[])", [tenantId, lines.map((line) => line.sku)],
      )).rows;
      const bySku = new Map(products.map((product) => [product.sku, product.id]));
      const done: { sku: string; requested: number; applied: number }[] = [];
      for (const line of lines) {
        const productId = bySku.get(line.sku);
        if (!productId) throw new HttpError(422, "unknown_sku", `No Stokka product for SKU ${line.sku}.`);
        // Earliest expiry first, then pick bins, then the fullest row.
        const rows = (await tx.query<{ id: string; location_id: string; lot: string; free: number }>(
          `SELECT i.id, i.location_id, i.lot, i.total - i.reserved AS free
             FROM inventory i JOIN locations l ON l.id = i.location_id
            WHERE i.tenant_id = $1 AND i.site_id = $2 AND i.product_id = $3 AND i.hold IS NULL AND i.total > i.reserved
            ORDER BY i.expires_at NULLS LAST, (l.type = 'pick-bin') DESC, free DESC, i.id FOR UPDATE OF i`,
          [tenantId, siteId, productId],
        )).rows;
        let left = line.quantity;
        for (const row of rows) {
          if (left === 0) break;
          const take = Math.min(left, row.free);
          await postMovement(tx, {
            tenantId, siteId, productId, locationId: row.location_id, lot: row.lot, delta: -take, reason: "Counter sale", ref: sale.number,
            idempotencyKey: `titecherp:${connectionId}:${sale.number}:${row.id}`,
          });
          left -= take;
        }
        done.push({ sku: line.sku, requested: line.quantity, applied: line.quantity - left });
      }
      await audit(tx, { tenantId, action: "titecherp.counter_sale", entity: sale.number, details: { hash, connection: connectionId, lines: done } });
      return { created: true, lines: done };
    }));
    const shortfall = result.lines.filter((line) => line.applied < line.requested).map((line) => ({ sku: line.sku, missing: line.requested - line.applied }));
    return reply.code(result.created ? 201 : 200).send({ number: sale.number, status: "booked", lines: result.lines, shortfall });
  });

  app.post(route, async (req, reply) => {
    const { id: connectionId, tenantId, siteId } = await connection(db, req);
    const order = NewOrder.parse(req.body);
    const lines = [...order.lines].sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0);
    const hash = digest(JSON.stringify({ customer: order.customer, lines }));
    const result = await runAsTenant(tenantId, () => withTx(db, async (tx) => {
      const site = await tx.query("SELECT id FROM sites WHERE tenant_id = $1 AND id = $2", [tenantId, siteId]);
      if (!site.rowCount) throw notFound("Site");
      const inserted = await tx.query(
        `INSERT INTO orders(tenant_id, site_id, number, customer, titecherp_payload_hash, titecherp_connection_id)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id, number) DO NOTHING RETURNING id, status`,
        [tenantId, siteId, order.number, order.customer, hash, connectionId],
      );
      if (!inserted.rowCount) {
        const existing = (await tx.query(
          "SELECT id, status, titecherp_payload_hash FROM orders WHERE tenant_id = $1 AND site_id = $2 AND number = $3 AND titecherp_connection_id = $4",
          [tenantId, siteId, order.number, connectionId],
        )).rows[0];
        if (!existing || existing.titecherp_payload_hash !== hash || existing.status === "cancelled") {
          throw conflict("order_conflict", "This order number is already in use or the order changed.");
        }
        return { id: existing.id as string, status: existing.status as string, created: false };
      }
      const products = (await tx.query<{ id: string; sku: string; owner: string }>(
        "SELECT id, sku, owner FROM products WHERE tenant_id = $1 AND sku = ANY($2::text[])",
        [tenantId, lines.map((line) => line.sku)],
      )).rows;
      const bySku = new Map(products.map((product) => [product.sku, product]));
      for (const line of lines) {
        const product = bySku.get(line.sku);
        if (!product) throw new HttpError(422, "unknown_sku", `No Stokka product for SKU ${line.sku}.`);
        if (product.owner && product.owner !== order.customer) {
          throw new HttpError(422, "owned_by_other_client", `SKU ${line.sku} belongs to another customer.`);
        }
      }
      const id = inserted.rows[0].id as string;
      await tx.query(
        `INSERT INTO order_lines(tenant_id, order_id, product_id, quantity)
         SELECT $1, $2, product_id, quantity FROM unnest($3::uuid[], $4::int[]) AS lines(product_id, quantity)`,
        [tenantId, id, lines.map((line) => bySku.get(line.sku)!.id), lines.map((line) => line.quantity)],
      );
      await audit(tx, { tenantId, action: "order.created", entity: order.number, details: { source: "titecherp" } });
      return { id, status: "new", created: true };
    }));
    return reply.code(result.created ? 201 : 200).send({ id: result.id, number: order.number, status: result.status });
  });

  app.get(route + "/:number", async (req) => {
    const { id: connectionId, tenantId, siteId } = await connection(db, req);
    const { number } = z.object({ number: OrderNumber }).parse(req.params);
    const result = await runAsTenant(tenantId, () => db.query(
      `SELECT id, number, status, shipped_at AS "shippedAt", titecherp_shipped_lines AS "shippedLines",
              -- Minutes of picking without the pauses. Unknown (null) when nobody pressed start, when the order was picked together
              -- with others in a wave, or when the task was plainly left open.
              (SELECT round(t.worked_seconds / 60.0, 1)::float FROM pick_tasks t WHERE t.order_id = orders.id AND t.status = 'completed'
                AND t.wave_id IS NULL AND t.worked_seconds BETWEEN 6 AND 14400) AS "pickMinutes"
       FROM orders WHERE tenant_id = $1 AND site_id = $2 AND number = $3 AND titecherp_connection_id = $4`,
      [tenantId, siteId, number, connectionId],
    ));
    if (!result.rows[0]) throw notFound("Order");
    return result.rows[0];
  });
}
