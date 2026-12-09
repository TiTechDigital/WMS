import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";
import { planCrossDock } from "../services/crossdock.js";
import { allocateOrder } from "../services/allocation.js";
import { receiveLines } from "./inbound.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Ins = Site.extend({ id: Id });
const Go = z.object({
  idempotencyKey: z.string().min(8).max(80),
  /** Where the goods wait for the outbound: a staging or dock location. */
  locationId: Id,
  lines: z.array(z.object({ lineId: Id, quantity: z.number().int().min(1).max(1_000_000), lot: z.string().trim().max(60).default(""), expiresAt: z.coerce.date().optional() })).min(1).max(500),
  /** Only these orders; by default every order the goods can complete. */
  orderIds: z.array(Id).max(500).optional(),
});

/** What is still to arrive on an ASN: expected minus received, per product. */
async function remaining(db: Pick<Db, "query">, tenantId: string, siteId: string, id: string) {
  const rows = (await db.query(
    `SELECT l.id, l.product_id, p.sku, p.name, l.expected_qty - l.received_qty AS left FROM inbound_lines l JOIN inbound_orders o ON o.id = l.inbound_id JOIN products p ON p.id = l.product_id
      WHERE o.id = $1 AND o.tenant_id = $2 AND o.site_id = $3 AND o.status IN ('expected','receiving') ORDER BY p.sku`, [id, tenantId, siteId])).rows;
  const incoming = new Map<string, number>();
  for (const r of rows) if (r.left > 0) incoming.set(r.product_id, (incoming.get(r.product_id) ?? 0) + r.left);
  return { rows, incoming };
}

export function crossDockRoutes(app: FastifyInstance, db: Db) {
  /** Orders the goods still to arrive on one ASN could complete, if they went straight out. */
  app.get("/sites/:siteId/inbound/:id/crossdock", async (req) => {
    const u = requireAuth(req);
    const { siteId, id } = Ins.parse(req.params);
    requireSite(u, siteId);
    const { rows, incoming } = await remaining(db, u.tenantId, siteId, id);
    if (!(await db.query("SELECT 1 FROM inbound_orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [id, u.tenantId, siteId])).rowCount) throw notFound("Inbound order");
    const plan = await planCrossDock(db, u.tenantId, siteId, incoming);
    return { lines: rows.filter((r) => r.left > 0).map((r) => ({ lineId: r.id, productId: r.product_id, sku: r.sku, name: r.name, remaining: r.left })), ...plan };
  });

  /** Every open ASN with the waiting orders it could serve, and the cross-dock history of the last 30 days. */
  app.get("/sites/:siteId/crossdock", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const asns = (await db.query("SELECT id, number, supplier, status, expected_at AS \"expectedAt\" FROM inbound_orders WHERE tenant_id = $1 AND site_id = $2 AND status IN ('expected','receiving') ORDER BY expected_at NULLS LAST, created_at LIMIT 100", [u.tenantId, siteId])).rows;
    const opportunities = [];
    for (const a of asns) {
      const { incoming } = await remaining(db, u.tenantId, siteId, a.id);
      const plan = await planCrossDock(db, u.tenantId, siteId, incoming);
      if (plan.matches.length) opportunities.push({ ...a, orders: plan.matches.length, units: plan.coveredUnits, incomingUnits: plan.incomingUnits, next: plan.matches.slice(0, 3).map((m) => m.number) });
    }
    const done = (await db.query(
      `SELECT count(DISTINCT order_id)::int AS orders, coalesce(sum(quantity),0)::int AS units FROM cross_docks WHERE tenant_id = $1 AND site_id = $2 AND created_at > now() - interval '30 days'`, [u.tenantId, siteId])).rows[0];
    const recent = (await db.query(
      `SELECT c.created_at AS "at", i.number AS inbound, o.number AS "order", p.sku, c.quantity FROM cross_docks c
         JOIN inbound_orders i ON i.id = c.inbound_id JOIN orders o ON o.id = c.order_id JOIN products p ON p.id = c.product_id
        WHERE c.tenant_id = $1 AND c.site_id = $2 ORDER BY c.created_at DESC, c.id LIMIT 30`, [u.tenantId, siteId])).rows;
    return { opportunities, last30Days: done, recent };
  });

  /**
   * Receive goods into a staging or dock location and reserve them for the waiting orders in the same step, so
   * nobody puts them away: each order gets its pick task and the goods leave from where they were unloaded.
   * Goods that no order can use stay in the location as ordinary stock, waiting for put-away.
   */
  app.post("/sites/:siteId/inbound/:id/crossdock", async (req, reply) => {
    const u = requirePermission(req, "inbound.receive");
    requirePermission(req, "order.release");
    const { siteId, id } = Ins.parse(req.params);
    requireSite(u, siteId);
    const b = Go.parse(req.body);
    const out = await withTx(db, async (tx) => {
      const loc = (await tx.query("SELECT code, type, status FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [b.locationId, u.tenantId, siteId])).rows[0];
      if (!loc) throw notFound("Location");
      if (loc.type !== "staging" && loc.type !== "dock") throw new HttpError(422, "not_cross_dock_location", "Cross-docking needs a staging or dock location to hold the goods until they ship.");
      if (loc.status !== "active") throw new HttpError(422, "location_not_active", `${loc.code} is ${loc.status}.`);
      const asn = (await tx.query("SELECT number FROM inbound_orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [id, u.tenantId, siteId])).rows[0];
      if (!asn) throw notFound("Inbound order");
      const lines = (await tx.query("SELECT id, product_id FROM inbound_lines WHERE inbound_id = $1 AND tenant_id = $2", [id, u.tenantId])).rows;
      const productOf = new Map(lines.map((l) => [l.id as string, l.product_id as string]));
      if (b.lines.some((l) => !productOf.has(l.lineId))) throw notFound("Inbound line");

      const rec = await receiveLines(tx, u, siteId, id, { idempotencyKey: b.idempotencyKey, lines: b.lines.map((l) => ({ ...l, locationId: b.locationId })) });
      // A retry of a request that was already processed posts nothing new and must not allocate again.
      if (rec.posted === 0) return { status: rec.status, received: 0, replayed: true, orders: [], skipped: [], leftInLocation: 0 };

      const incoming = new Map<string, number>();
      for (const l of b.lines) incoming.set(productOf.get(l.lineId)!, (incoming.get(productOf.get(l.lineId)!) ?? 0) + l.quantity);
      const received = [...incoming.values()].reduce((s, n) => s + n, 0);
      const plan = await planCrossDock(tx, u.tenantId, siteId, incoming, { alreadyInStock: true, orderIds: b.orderIds });

      const orders: { orderId: string; number: string; units: number }[] = [];
      const skipped: { number: string; reason: string }[] = [];
      let crossed = 0;
      for (const m of plan.matches) {
        await tx.query("SAVEPOINT cd");
        try {
          const o = (await tx.query("SELECT id, number, status FROM orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [m.orderId, u.tenantId, siteId])).rows[0];
          if (!o || o.status !== "new") throw new HttpError(409, "wrong_status", "The order is no longer waiting.");
          const r = await allocateOrder(tx, u, siteId, o, b.locationId);
          // Only the units that came from this location count: an order served from the shelves alone is not cross-docked.
          const here = new Map<string, number>();
          for (const t of r.taken) if (t.locationId === b.locationId) here.set(t.productId, (here.get(t.productId) ?? 0) + t.quantity);
          const units = [...here.values()].reduce((s, n) => s + n, 0);
          if (units === 0) throw new HttpError(409, "nothing_to_cross", "No arriving unit was left for this order.");
          for (const [productId, quantity] of here) await tx.query("INSERT INTO cross_docks(tenant_id, site_id, inbound_id, order_id, product_id, location_id, quantity, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [u.tenantId, siteId, id, o.id, productId, b.locationId, quantity, u.id]);
          await tx.query("RELEASE SAVEPOINT cd");
          orders.push({ orderId: o.id, number: o.number, units });
          crossed += units;
        } catch (e) {
          await tx.query("ROLLBACK TO SAVEPOINT cd");
          skipped.push({ number: m.number, reason: (e as Error).message });
        }
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "inbound.crossdock", entity: asn.number, details: { location: loc.code, received, crossed, orders: orders.length } });
      return { status: rec.status, received, replayed: false, location: loc.code, orders, skipped, leftInLocation: received - crossed };
    });
    return reply.code(out.replayed ? 200 : 201).send(out);
  });
}
