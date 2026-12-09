import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict } from "../errors.js";
import { createTransfer } from "../services/transfers.js";
import { loadGeo, spotOf } from "../services/floor.js";
import { planSlotting, type SlotLoc, type SlotPlan, type SlotProduct, type SlotStock } from "../services/slotting.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Params = z.object({ days: z.coerce.number().int().min(7).max(365).default(90), maxMoves: z.coerce.number().int().min(2).max(100).default(30), minSaving: z.coerce.number().min(0).max(100000).default(20) });

/** Builds the plan from the site's real data: order lines of the last N days, stock, the floor plan and the transfers already waiting. */
async function buildPlan(db: Db, tenantId: string, siteId: string, p: z.infer<typeof Params>): Promise<SlotPlan> {
  const [geo, locRows, stockRows, prodRows, openRows] = await Promise.all([
    loadGeo(db, tenantId, siteId),
    db.query(`SELECT lo.id, lo.code, lo.type, lo.capacity, lo.bay, lo.level, li.x::float8 AS rx, li.y::float8 AS ry, li.w::float8 AS rw, li.h::float8 AS rh, li.props AS "rackProps"
                FROM locations lo LEFT JOIN layout_items li ON li.id = lo.layout_item_id
               WHERE lo.tenant_id = $1 AND lo.site_id = $2 AND lo.status = 'active' AND lo.type IN ('pick-bin','pallet','bulk')`, [tenantId, siteId]),
    db.query("SELECT product_id AS \"productId\", location_id AS \"locationId\", total, reserved, (hold IS NOT NULL) AS held FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND total > 0", [tenantId, siteId]),
    db.query(`SELECT p.id, p.sku, p.name, coalesce(v.picks, 0)::int AS picks, coalesce(v.units, 0)::int AS units
                FROM products p LEFT JOIN (
                  SELECT l.product_id, count(*) AS picks, sum(l.quantity) AS units FROM order_lines l JOIN orders o ON o.id = l.order_id
                   WHERE o.tenant_id = $1 AND o.site_id = $2 AND o.status <> 'cancelled' AND o.created_at >= now() - make_interval(days => $3) GROUP BY l.product_id) v ON v.product_id = p.id
               WHERE p.tenant_id = $1 AND (v.picks > 0 OR EXISTS (SELECT 1 FROM inventory i WHERE i.product_id = p.id AND i.site_id = $2 AND i.total > 0))`, [tenantId, siteId, p.days]),
    db.query(`SELECT t.from_location_id AS "fromId", t.to_location_id AS "toId", l.product_id AS "productId" FROM transfer_orders t JOIN transfer_lines l ON l.transfer_id = t.id
               WHERE t.tenant_id = $1 AND t.site_id = $2 AND t.status IN ('requested','in_transit') AND t.reason LIKE 'Slotting%'`, [tenantId, siteId]),
  ]);
  const locs: SlotLoc[] = locRows.rows.map((r: Record<string, unknown>) => {
    const at = spotOf({ rx: r.rx as number | null, ry: r.ry as number | null, rw: r.rw as number | null, rh: r.rh as number | null, bay: r.bay as number | null, rackProps: r.rackProps as Record<string, unknown> | null });
    return { id: r.id as string, code: r.code as string, kind: r.type === "pick-bin" ? "pick" : "reserve", capacity: Number(r.capacity) || 0, x: at?.x ?? null, y: at?.y ?? null, level: (r.level as number | null) ?? null };
  });
  const open = openRows.rows as { fromId: string; toId: string; productId: string }[];
  return planSlotting(prodRows.rows as SlotProduct[], locs, stockRows.rows as SlotStock[], {
    start: geo.start, days: p.days, minSaving: p.minSaving, maxMoves: p.maxMoves,
    lockedProducts: new Set(open.map((o) => o.productId)), takenLocations: new Set(open.flatMap((o) => [o.fromId, o.toId])),
  });
}

export function slottingRoutes(app: FastifyInstance, db: Db) {
  /** The slotting plan: ABC classes, the walking saved, and the moves proposed. Nothing changes until moves are released. */
  app.get("/sites/:siteId/slotting", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const p = Params.parse(req.query);
    const plan = await buildPlan(db, u.tenantId, siteId, p);
    return { days: p.days, ...plan, classes: plan.classes.slice(0, 500) };
  });

  /** Release the chosen proposals as transfer orders (one per move). The plan is rebuilt first, so a proposal that is out of date is refused. */
  app.post("/sites/:siteId/slotting/apply", async (req, reply) => {
    const u = requirePermission(req, "transfer.create");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Params.extend({ ids: z.array(z.string().min(3).max(1000)).min(1).max(100) }).parse(req.body);
    const plan = await buildPlan(db, u.tenantId, siteId, b);
    const chosen = plan.proposals.filter((x) => b.ids.includes(x.id));
    if (chosen.length !== new Set(b.ids).size) throw conflict("plan_changed", "The plan has changed since you opened it. Refresh and choose again.");
    return withTx(db, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`slot:${u.tenantId}`]);
      let n = (await tx.query("SELECT count(*)::int AS n FROM transfer_orders WHERE tenant_id = $1 AND number LIKE 'SLOT-%'", [u.tenantId])).rows[0].n as number;
      const numbers: string[] = [];
      for (const prop of chosen) for (const m of prop.moves) {
        const number = `SLOT-${String(++n).padStart(4, "0")}`;
        await createTransfer(tx, u, siteId, { number, type: "internal", fromLocationId: m.fromLocationId, toLocationId: m.toLocationId, reason: `Slotting (${prop.kind}): ${m.sku} ${m.from} to ${m.to}`.slice(0, 200), lines: [{ productId: m.productId, quantity: m.quantity }] });
        numbers.push(number);
      }
      return reply.code(201).send({ created: numbers.length, numbers, savedM: Math.round(chosen.reduce((s, x) => s + x.savingM, 0) * 10) / 10 });
    });
  });
}
