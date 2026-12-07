import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { runAsTenant, withTx, type Db } from "../db.js";
import { conflict, HttpError, notFound } from "../errors.js";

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
const Settings = z.object({ tenantId: z.uuid(), siteId: z.uuid(), token: z.string().min(32) });
const digest = (value: string) => createHash("sha256").update(value).digest();

function connection(req: FastifyRequest) {
  const settings = Settings.safeParse({
    tenantId: process.env.TITECHERP_TENANT_ID,
    siteId: process.env.TITECHERP_SITE_ID,
    token: process.env.TITECHERP_TOKEN,
  });
  if (!settings.success) throw notFound("Integration");
  const authorization = req.headers.authorization;
  if (!authorization || !timingSafeEqual(digest(authorization), digest(`Bearer ${settings.data.token}`))) {
    throw new HttpError(401, "unauthenticated", "An integration credential is required.");
  }
  return settings.data;
}

export function titechErpRoutes(app: FastifyInstance, db: Db) {
  app.post(route, async (req, reply) => {
    const { tenantId, siteId } = connection(req);
    const order = NewOrder.parse(req.body);
    const lines = [...order.lines].sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0);
    const hash = digest(JSON.stringify({ customer: order.customer, lines })).toString("hex");
    const result = await runAsTenant(tenantId, () => withTx(db, async (tx) => {
      const site = await tx.query("SELECT id FROM sites WHERE tenant_id = $1 AND id = $2", [tenantId, siteId]);
      if (!site.rowCount) throw notFound("Site");
      const inserted = await tx.query(
        `INSERT INTO orders(tenant_id, site_id, number, customer, titecherp_payload_hash)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, number) DO NOTHING RETURNING id, status`,
        [tenantId, siteId, order.number, order.customer, hash],
      );
      if (!inserted.rowCount) {
        const existing = (await tx.query(
          "SELECT id, status, titecherp_payload_hash FROM orders WHERE tenant_id = $1 AND site_id = $2 AND number = $3",
          [tenantId, siteId, order.number],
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
    const { tenantId, siteId } = connection(req);
    const { number } = z.object({ number: OrderNumber }).parse(req.params);
    const result = await runAsTenant(tenantId, () => db.query(
      `SELECT id, number, status, shipped_at AS "shippedAt", titecherp_shipped_lines AS "shippedLines"
       FROM orders WHERE tenant_id = $1 AND site_id = $2 AND number = $3 AND titecherp_payload_hash IS NOT NULL`,
      [tenantId, siteId, number],
    ));
    if (!result.rows[0]) throw notFound("Order");
    return result.rows[0];
  });
}
