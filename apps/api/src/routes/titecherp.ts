import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { runAsTenant, withTx, type Db } from "../db.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { requirePermission, requireSite, requireStepUp } from "../plugins/auth.js";
import { checkEndpointUrl } from "../services/automation.js";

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
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const Sku = z.string().trim().min(1).max(140);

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
      erpName: z.string().trim().min(1).max(80),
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
    const token = randomBytes(32).toString("base64url");
    const webhookSecret = input.callbackUrl ? randomBytes(32).toString("base64url") : null;
    const id = await withTx(db, async (tx) => {
      // Pair again to rotate credentials. Keep this connection's order history.
      const result = await tx.query(
        `INSERT INTO titecherp_connections(tenant_id, site_id, erp_name, token_hash)
         VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, site_id, erp_name)
         DO UPDATE SET token_hash = excluded.token_hash, active = true RETURNING id, endpoint_id`,
        [user.tenantId, input.siteId, input.erpName, digest(token)],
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
          [user.tenantId, `TiTechERP ${randomBytes(12).toString("hex")}`, input.callbackUrl,
            webhookSecret, digest(randomBytes(32).toString("base64url")), user.id],
        );
        endpointId = endpoint.rows[0].id;
      }
      await tx.query("UPDATE titecherp_connections SET endpoint_id = $1 WHERE id = $2", [endpointId, row.id]);
      await audit(tx, { tenantId: user.tenantId, userId: user.id, action: "titecherp.connected", entity: row.id });
      return row.id as string;
    });
    return reply.header("cache-control", "no-store").code(201).send({ id, token, webhookSecret });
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
      `SELECT id, number, status, shipped_at AS "shippedAt", titecherp_shipped_lines AS "shippedLines"
       FROM orders WHERE tenant_id = $1 AND site_id = $2 AND number = $3 AND titecherp_connection_id = $4`,
      [tenantId, siteId, number, connectionId],
    ));
    if (!result.rows[0]) throw notFound("Order");
    return result.rows[0];
  });
}
