import { AddressSchema } from "./shipments.js";
import { emit, taskLines } from "../services/automation.js";
import { enforceWorkflows } from "../services/workflow.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { postMovement, release, reserve } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Ord = Site.extend({ id: Id });
const NewOrder = z.object({
  number: z.string().trim().min(1).max(40),
  customer: z.string().trim().max(120).default(""),
  lines: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(500),
  shipTo: AddressSchema.optional(),
  carrier: z.string().trim().max(60).default(""),
});

async function lockOrder(tx: Tx, u: { tenantId: string }, siteId: string, id: string) {
  const o = (await tx.query("SELECT id, number, status, titecherp_payload_hash, titecherp_connection_id FROM orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
  if (!o) throw notFound("Order");
  return o as { id: string; number: string; status: string; titecherp_payload_hash: string | null; titecherp_connection_id: string | null };
}
/** Size of an order as workflows see it. */
async function orderFacts(tx: Tx, id: string) {
  const r = (await tx.query(
    `SELECT coalesce(sum(l.quantity),0)::int AS units, coalesce(sum(l.quantity * p.unit_price),0)::float AS value, count(*)::int AS lines, max(o.customer) AS customer, max(o.priority) AS priority
       FROM order_lines l JOIN products p ON p.id = l.product_id JOIN orders o ON o.id = l.order_id WHERE l.order_id = $1`, [id])).rows[0];
  return { units: r.units as number, value: Math.round(r.value * 100) / 100, lines: r.lines as number, customer: (r.customer ?? "") as string, priority: (r.priority ?? "normal") as string };
}
const need = (o: { status: string }, ...ok: string[]) => {
  if (!ok.includes(o.status)) throw conflict("wrong_status", `The order is ${o.status}; this action needs it to be ${ok.join(" or ")}.`);
};

export function orderRoutes(app: FastifyInstance, db: Db) {
  /** Newest first, 200 by default. `before` is the `nextBefore` of the previous page; `status` and `q` (start of the order number or customer) narrow it. */
  app.get("/sites/:siteId/orders", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(200), before: z.string().regex(/^[^|]+\|[0-9a-f-]{36}$/).optional(), status: z.enum(["new", "allocated", "picked", "shipped", "cancelled", "open"]).optional(), q: z.string().trim().max(60).optional() }).parse(req.query);
    const where = ["o.tenant_id = $1", "o.site_id = $2"];
    const args: unknown[] = [u.tenantId, siteId];
    if (q.status === "open") where.push("o.status IN ('new', 'allocated', 'picked')");
    else if (q.status) { args.push(q.status); where.push(`o.status = $${args.length}`); }
    if (q.before) { const [at, id] = q.before.split("|"); args.push(at, id); where.push(`(o.created_at, o.id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`); }
    if (q.q) { args.push(q.q.toLowerCase().replace(/[%_\\]/g, (c) => "\\" + c) + "%"); where.push(`(lower(o.number) LIKE $${args.length} OR lower(o.customer) LIKE $${args.length})`); }
    const { rows } = await db.query(
      `SELECT o.id, o.number, o.customer, o.status, o.priority, o.carrier, o.created_at AS "createdAt", o.shipped_at AS "shippedAt", o.ship_to AS "shipTo", to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorAt", x.lines
         FROM (SELECT * FROM orders o WHERE ${where.join(" AND ")} ORDER BY o.created_at DESC, o.id DESC LIMIT ${q.limit + 1}) o
         CROSS JOIN LATERAL (SELECT json_agg(json_build_object('id', l.id, 'productId', l.product_id, 'sku', p.sku, 'name', p.name, 'quantity', l.quantity, 'unitPrice', p.unit_price) ORDER BY p.sku) AS lines
                               FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = o.id) x
        WHERE x.lines IS NOT NULL ORDER BY o.created_at DESC, o.id DESC`, args);
    const more = rows.length > q.limit;
    const page = more ? rows.slice(0, q.limit) : rows;
    const last = page[page.length - 1];
    // The cursor keeps microseconds; a JavaScript date would round them and could skip or repeat orders.
    return { orders: page.map(({ cursorAt: _c, ...o }) => o), nextBefore: more && last ? `${last.cursorAt}|${last.id}` : null };
  });

  /** Sets or corrects where an order goes (carriers need it for prices and labels). */
  app.put("/sites/:siteId/orders/:id/ship-to", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const a = AddressSchema.parse(req.body);
    const r = await db.query("UPDATE orders SET ship_to = $1 WHERE id = $2 AND tenant_id = $3 AND site_id = $4 AND status IN ('new','allocated','picked') RETURNING id", [JSON.stringify(a), id, u.tenantId, siteId]);
    if (!r.rows.length) throw notFound("Order");
    return { ok: true };
  });

  app.post("/sites/:siteId/orders", async (req, reply) => {
    const u = requirePermission(req, "order.release");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = NewOrder.parse(req.body);
    const id = await withTx(db, async (tx) => {
      let o;
      try { o = await tx.query("INSERT INTO orders(tenant_id, site_id, number, customer, created_by, ship_to, carrier) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, siteId, b.number, b.customer, u.id, b.shipTo ? JSON.stringify(b.shipTo) : null, b.carrier]); }
      catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "An order with that number already exists."); throw e; }
      for (const l of b.lines) {
        const prod = (await tx.query("SELECT sku, owner FROM products WHERE id = $1 AND tenant_id = $2", [l.productId, u.tenantId])).rows[0];
        if (!prod) throw notFound("Product");
        if (prod.owner !== "" && prod.owner !== b.customer) throw new HttpError(422, "owned_by_other_client", `${prod.sku} belongs to ${prod.owner}, so it cannot go on an order for ${b.customer || "no client"}.`);
        await tx.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,$4)", [u.tenantId, o.rows[0].id, l.productId, l.quantity]);
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.created", entity: b.number });
      return o.rows[0].id as string;
    });
    return reply.code(201).send({ id });
  });

  /** Reserve stock for every line, earliest expiry first. All lines or none: a short order stays new. */
  app.post("/sites/:siteId/orders/:id/allocate", async (req) => {
    const u = requirePermission(req, "order.release");
    const { siteId, id } = Ord.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const o = await lockOrder(tx, u, siteId, id);
      need(o, "new");
      await enforceWorkflows(tx, u, "order.allocate", await orderFacts(tx, id), o.number);
      const shelf = (await tx.query("SELECT t.min_shelf_life_days AS d FROM orders o JOIN client_terms t ON t.tenant_id = o.tenant_id AND t.customer = o.customer WHERE o.id = $1", [id])).rows[0]?.d as number | undefined ?? 0;
      const lines = (await tx.query("SELECT id, product_id, quantity FROM order_lines WHERE order_id = $1 ORDER BY id", [id])).rows;
      let reservations = 0;
      for (const l of lines) {
        let left = l.quantity as number;
        const stock = (await tx.query(
          `SELECT id, total - reserved AS free FROM inventory
            WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 AND hold IS NULL AND total - reserved > 0
              AND ($4::int = 0 OR expires_at IS NULL OR expires_at >= now() + make_interval(days => $4::int))
            ORDER BY expires_at NULLS LAST, id FOR UPDATE`, [u.tenantId, siteId, l.product_id, shelf])).rows;
        for (const s of stock) {
          if (left === 0) break;
          const take = Math.min(left, s.free);
          await reserve(tx, { tenantId: u.tenantId, inventoryId: s.id, quantity: take });
          await tx.query("INSERT INTO reservations(tenant_id, order_line_id, inventory_id, quantity) VALUES ($1,$2,$3,$4)", [u.tenantId, l.id, s.id, take]);
          left -= take; reservations++;
        }
        if (left > 0) throw new HttpError(409, "insufficient_stock", `Short by ${left} units on one line; nothing was reserved.`);
      }
      await tx.query("UPDATE orders SET status = 'allocated' WHERE id = $1", [id]);
      const made = await tx.query("INSERT INTO pick_tasks(tenant_id, site_id, order_id, number) VALUES ($1,$2,$3,$4) ON CONFLICT (order_id) DO NOTHING RETURNING number", [u.tenantId, siteId, id, `PICK-${o.number}`]);
      if (made.rowCount) await emit(tx, u.tenantId, "pick_task.created", { task: made.rows[0].number, order: o.number, lines: await taskLines(tx, id) });
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.allocated", entity: o.number, details: { reservations } });
      return { status: "allocated", reservations };
    });
  });

  app.post("/sites/:siteId/orders/:id/pick", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Ord.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const o = await lockOrder(tx, u, siteId, id);
      need(o, "allocated");
      await tx.query("UPDATE reservations SET picked = true, picked_qty = quantity WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = $1)", [id]);
      await tx.query("UPDATE pick_tasks SET status = 'completed', started_at = coalesce(started_at, now()) WHERE order_id = $1", [id]);
      await tx.query("UPDATE orders SET status = 'picked' WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.picked", entity: o.number });
      return { status: "picked" };
    });
  });

  /** Ship: the reserved units leave stock through the ledger. */
  app.post("/sites/:siteId/orders/:id/ship", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Ord.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const o = await lockOrder(tx, u, siteId, id);
      need(o, "picked");
      await enforceWorkflows(tx, u, "order.ship", await orderFacts(tx, id), o.number);
      const rs = (await tx.query(
        `SELECT r.id, r.quantity, r.inventory_id, i.product_id, i.location_id, i.lot, p.sku FROM reservations r
           JOIN order_lines l ON l.id = r.order_line_id JOIN inventory i ON i.id = r.inventory_id
           JOIN products p ON p.id = i.product_id WHERE l.order_id = $1 ORDER BY r.inventory_id`, [id])).rows;
      for (const r of rs) {
        await release(tx, { tenantId: u.tenantId, inventoryId: r.inventory_id, quantity: r.quantity });
        await postMovement(tx, { tenantId: u.tenantId, siteId, productId: r.product_id, locationId: r.location_id, lot: r.lot, delta: -r.quantity, reason: "Shipment", ref: o.number, actorUserId: u.id });
      }
      await tx.query("DELETE FROM reservations WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = $1)", [id]);
      const quantities = new Map<string, number>();
      if (o.titecherp_payload_hash) {
        for (const row of rs) quantities.set(row.sku, (quantities.get(row.sku) ?? 0) + row.quantity);
      }
      const shippedLines = o.titecherp_payload_hash
        ? JSON.stringify([...quantities].map(([sku, quantity]) => ({ sku, quantity })))
        : null;
      await tx.query(
        "UPDATE orders SET status = 'shipped', shipped_at = now(), titecherp_shipped_lines = $2 WHERE id = $1",
        [id, shippedLines],
      );
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.shipped", entity: o.number });
      await emit(tx, u.tenantId, "order.shipped", { order: o.number });
      if (o.titecherp_connection_id) {
        await tx.query(
          `INSERT INTO automation_deliveries(tenant_id, endpoint_id, event, payload)
           SELECT tenant_id, endpoint_id, 'order.shipped', $2::jsonb
           FROM titecherp_connections WHERE id = $1 AND active AND endpoint_id IS NOT NULL`,
          [o.titecherp_connection_id, JSON.stringify({
            event: "order.shipped", at: new Date().toISOString(), order: o.number,
            orderId: id, connectionId: o.titecherp_connection_id,
          })],
        );
      }
      return { status: "shipped" };
    });
  });

  app.post("/sites/:siteId/orders/:id/priority", async (req) => {
    const u = requirePermission(req, "order.release");
    const { siteId, id } = Ord.parse(req.params);
    requireSite(u, siteId);
    const { priority } = z.object({ priority: z.enum(["low", "normal", "high", "urgent"]) }).parse(req.body);
    const r = await db.query("UPDATE orders SET priority = $4 WHERE id = $1 AND tenant_id = $2 AND site_id = $3 AND status NOT IN ('shipped','cancelled') RETURNING number", [id, u.tenantId, siteId, priority]);
    if (!r.rowCount) throw notFound("Order");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "order.priority", entity: r.rows[0].number, details: { priority } });
    return { priority };
  });

  /** Change quantities before picking starts. Reserved stock is released and the order goes back to new, to be allocated again. A quantity of 0 removes the line. */
  app.post("/sites/:siteId/orders/:id/lines", async (req) => {
    const u = requirePermission(req, "order.release");
    const { siteId, id } = Ord.parse(req.params);
    requireSite(u, siteId);
    const { lines } = z.object({ lines: z.array(z.object({ lineId: z.string().uuid(), quantity: z.number().int().min(0).max(1_000_000) })).min(1).max(500) }).parse(req.body);
    return withTx(db, async (tx) => {
      const o = await lockOrder(tx, u, siteId, id);
      need(o, "new", "allocated");
      if (o.titecherp_payload_hash) {
        throw conflict("erp_order", "TiTechERP order quantities cannot be edited in Stokka.");
      }
      const own = (await tx.query("SELECT id FROM order_lines WHERE order_id = $1", [id])).rows.map((r) => r.id as string);
      if (lines.some((l) => !own.includes(l.lineId)) || new Set(lines.map((l) => l.lineId)).size !== lines.length) throw notFound("Order line");
      if (!lines.some((l) => l.quantity > 0) && lines.length >= own.length) throw new HttpError(422, "empty_order", "An order needs at least one line. Cancel it instead.");
      if ((await tx.query("SELECT 1 FROM reservations r JOIN order_lines l ON l.id = r.order_line_id WHERE l.order_id = $1 AND r.picked_qty > 0 LIMIT 1", [id])).rowCount) throw conflict("picking_started", "Picking has started; cancel the order instead.");
      const rs = (await tx.query("SELECT r.quantity, r.inventory_id FROM reservations r JOIN order_lines l ON l.id = r.order_line_id WHERE l.order_id = $1 ORDER BY r.inventory_id", [id])).rows;
      for (const r of rs) await release(tx, { tenantId: u.tenantId, inventoryId: r.inventory_id, quantity: r.quantity });
      await tx.query("DELETE FROM reservations WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = $1)", [id]);
      await tx.query("DELETE FROM pick_tasks WHERE order_id = $1", [id]);
      for (const l of lines) {
        if (l.quantity === 0) await tx.query("DELETE FROM order_lines WHERE id = $1", [l.lineId]);
        else await tx.query("UPDATE order_lines SET quantity = $2 WHERE id = $1", [l.lineId, l.quantity]);
      }
      await tx.query("UPDATE orders SET status = 'new' WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.modified", entity: o.number, details: { lines: lines.length } });
      return { status: "new" };
    });
  });

  app.post("/sites/:siteId/orders/:id/cancel", async (req) => {
    const u = requirePermission(req, "order.release");
    const { siteId, id } = Ord.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const o = await lockOrder(tx, u, siteId, id);
      need(o, "new", "allocated", "picked");
      const rs = (await tx.query("SELECT r.quantity, r.inventory_id FROM reservations r JOIN order_lines l ON l.id = r.order_line_id WHERE l.order_id = $1 ORDER BY r.inventory_id", [id])).rows;
      for (const r of rs) await release(tx, { tenantId: u.tenantId, inventoryId: r.inventory_id, quantity: r.quantity });
      await tx.query("DELETE FROM reservations WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = $1)", [id]);
      await tx.query("DELETE FROM pick_tasks WHERE order_id = $1", [id]);
      await tx.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.cancelled", entity: o.number });
      return { status: "cancelled" };
    });
  });
}
