import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth } from "../plugins/auth.js";
import { forbidden, HttpError } from "../errors.js";

const Id = z.string().uuid();

/** The signed-in person must be a customer-portal login; everything below is limited to that client. */
function portalUser(req: FastifyRequest) {
  const u = requireAuth(req);
  if (!u.portalCustomer) throw forbidden("This area is for customer-portal logins.");
  return { ...u, customer: u.portalCustomer };
}

/** What a client sees of its own goods: stock, orders, invoices, and the right to place an order for products it owns. */
export function portalRoutes(app: FastifyInstance, db: Db) {
  app.get("/portal/me", async (req) => {
    const u = portalUser(req);
    return { customer: u.customer, name: u.name };
  });

  app.get("/portal/stock", async (req) => {
    const u = portalUser(req);
    const { rows } = await db.query(
      `SELECT p.id AS "productId", p.sku, p.name, coalesce(sum(i.total), 0)::int AS "onHand", coalesce(sum(i.reserved), 0)::int AS reserved,
              coalesce(sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL), 0)::int AS available,
              coalesce(json_agg(json_build_object('lot', i.lot, 'quantity', i.total, 'expiresAt', i.expires_at, 'onHold', i.hold IS NOT NULL) ORDER BY i.expires_at NULLS LAST, i.lot) FILTER (WHERE i.id IS NOT NULL AND i.total > 0), '[]') AS lots
         FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.site_id = ANY($3::uuid[])
        WHERE p.tenant_id = $1 AND p.owner = $2 GROUP BY p.id ORDER BY p.sku`, [u.tenantId, u.customer, u.siteIds]);
    return { stock: rows };
  });

  app.get("/portal/orders", async (req) => {
    const u = portalUser(req);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), before: z.string().regex(/^[^|]+\|[0-9a-f-]{36}$/).optional() }).parse(req.query);
    const args: unknown[] = [u.tenantId, u.customer, u.siteIds];
    let cursor = "";
    if (q.before) { const [at, id] = q.before.split("|"); args.push(at, id); cursor = `AND (o.created_at, o.id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`; }
    const { rows } = await db.query(
      `SELECT o.id, o.number, o.status, o.created_at AS "createdAt", o.shipped_at AS "shippedAt", to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt",
              (SELECT json_agg(json_build_object('sku', p.sku, 'name', p.name, 'quantity', l.quantity) ORDER BY p.sku) FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = o.id) AS lines
         FROM orders o WHERE o.tenant_id = $1 AND o.customer = $2 AND o.site_id = ANY($3::uuid[]) ${cursor} ORDER BY o.created_at DESC, o.id DESC LIMIT ${q.limit + 1}`, args);
    const more = rows.length > q.limit;
    const page = more ? rows.slice(0, q.limit) : rows;
    const last = page[page.length - 1];
    return { orders: page.map(({ cursorAt: _c, ...o }) => o), nextBefore: more && last ? `${last.cursorAt}|${last.id}` : null };
  });

  /** The client asks for goods to be sent. It lands as a new order for the warehouse to release; nothing is reserved yet. */
  app.post("/portal/orders", async (req, reply) => {
    const u = portalUser(req);
    const b = z.object({ reference: z.string().trim().max(40).optional(), lines: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(100_000) })).min(1).max(100) }).parse(req.body);
    if (!u.siteIds.length) throw new HttpError(422, "no_site", "This login has no warehouse yet. Ask your contact.");
    const out = await withTx(db, async (tx) => {
      const ids = [...new Set(b.lines.map((l) => l.productId))];
      const own = (await tx.query("SELECT id FROM products WHERE tenant_id = $1 AND owner = $2 AND status = 'active' AND id = ANY($3::uuid[])", [u.tenantId, u.customer, ids])).rows.length;
      if (own !== ids.length) throw new HttpError(422, "not_your_product", "You can only order products that belong to you.");
      const number = `PORTAL-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
      const o = (await tx.query("INSERT INTO orders(tenant_id, site_id, number, customer, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id", [u.tenantId, u.siteIds[0], number, u.customer, u.id])).rows[0].id as string;
      for (const l of b.lines) await tx.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,$4)", [u.tenantId, o, l.productId, l.quantity]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "portal.order_placed", entity: number, details: { customer: u.customer, reference: b.reference ?? "" } });
      return { id: o, number };
    });
    return reply.code(201).send(out);
  });

  app.get("/portal/invoices", async (req) => {
    const u = portalUser(req);
    const { rows } = await db.query(
      `SELECT number, to_char(period_from, 'YYYY-MM-DD') AS "from", to_char(period_to, 'YYYY-MM-DD') AS "to", lines, subtotal::float8 AS subtotal, tax::float8 AS tax, total::float8 AS total, status, created_at AS "createdAt"
         FROM invoices WHERE tenant_id = $1 AND customer = $2 AND status <> 'void' ORDER BY created_at DESC LIMIT 200`, [u.tenantId, u.customer]);
    return { invoices: rows };
  });
}
