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
/** mode: how past orders count. flat = every order in the period equally; recent = newer orders count more (half weight every third of the period);
 *  seasonal = half recent demand, half what was ordered over the same coming period a year ago. affinity: metres of walking per order that holds two products (0 = ignore). */
const Params = z.object({
  days: z.coerce.number().int().min(7).max(365).default(90), maxMoves: z.coerce.number().int().min(2).max(100).default(30), minSaving: z.coerce.number().min(0).max(100000).default(20),
  mode: z.enum(["flat", "recent", "seasonal"]).default("recent"), affinity: z.coerce.number().min(0).max(10).default(1),
});
const RECENT_NORMALISER = (3 * Math.LN2) / (1 - 0.125); // makes a steady demand give the same count as "flat"

/** Builds the plan from the site's real data: order lines of the last N days, stock, the floor plan and the transfers already waiting. */
async function buildPlan(db: Db, tenantId: string, siteId: string, p: z.infer<typeof Params>): Promise<SlotPlan> {
  const [geo, locRows, stockRows, prodRows, openRows, pairRows] = await Promise.all([
    loadGeo(db, tenantId, siteId),
    db.query(`SELECT lo.id, lo.code, lo.type, lo.capacity, lo.max_weight_kg::float8 AS "maxKg", (lo.volume_m3)::float8 AS "maxM3", lo.bay, lo.level, li.x::float8 AS rx, li.y::float8 AS ry, li.w::float8 AS rw, li.h::float8 AS rh, li.props AS "rackProps"
                FROM locations lo LEFT JOIN layout_items li ON li.id = lo.layout_item_id
               WHERE lo.tenant_id = $1 AND lo.site_id = $2 AND lo.status = 'active' AND lo.type IN ('pick-bin','pallet','bulk','cold')`, [tenantId, siteId]),
    db.query("SELECT product_id AS \"productId\", location_id AS \"locationId\", total, reserved, (hold IS NOT NULL) AS held FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND total > 0", [tenantId, siteId]),
    db.query(`SELECT p.id, p.sku, p.name, p.weight_kg::float8 AS "weightKg", (p.length_cm * p.width_cm * p.height_cm / 1000000)::float8 AS "volM3", p.storage,
                     coalesce(v.flat, 0)::int AS flat, coalesce(v.recent, 0)::float8 AS recent, coalesce(v.ahead, 0)::int AS ahead, coalesce(v.units, 0)::int AS units
                FROM products p LEFT JOIN (
                  SELECT l.product_id,
                         count(*) FILTER (WHERE o.created_at >= now() - make_interval(days => $3)) AS flat,
                         sum(power(0.5, extract(epoch FROM now() - o.created_at) / 86400.0 / ($3::float8 / 3))) FILTER (WHERE o.created_at >= now() - make_interval(days => $3)) AS recent,
                         count(*) FILTER (WHERE o.created_at >= now() - interval '365 days' AND o.created_at < now() - interval '365 days' + make_interval(days => $3)) AS ahead,
                         sum(l.quantity) FILTER (WHERE o.created_at >= now() - make_interval(days => $3)) AS units
                    FROM order_lines l JOIN orders o ON o.id = l.order_id
                   WHERE o.tenant_id = $1 AND o.site_id = $2 AND o.status <> 'cancelled' AND o.created_at >= now() - make_interval(days => CASE WHEN $4 = 'seasonal' THEN 366 ELSE $3 END)
                   GROUP BY l.product_id) v ON v.product_id = p.id
               WHERE p.tenant_id = $1 AND (v.flat > 0 OR v.ahead > 0 OR EXISTS (SELECT 1 FROM inventory i WHERE i.product_id = p.id AND i.site_id = $2 AND i.total > 0))`, [tenantId, siteId, p.days, p.mode]),
    db.query(`SELECT t.from_location_id AS "fromId", t.to_location_id AS "toId", l.product_id AS "productId" FROM transfer_orders t JOIN transfer_lines l ON l.transfer_id = t.id
               WHERE t.tenant_id = $1 AND t.site_id = $2 AND t.status IN ('requested','in_transit') AND t.reason LIKE 'Slotting%'`, [tenantId, siteId]),
    p.affinity === 0 ? Promise.resolve({ rows: [] }) : db.query(
      `SELECT a.product_id AS a, b.product_id AS b, count(DISTINCT a.order_id)::int AS n
         FROM order_lines a JOIN order_lines b ON b.order_id = a.order_id AND a.product_id < b.product_id JOIN orders o ON o.id = a.order_id
        WHERE o.tenant_id = $1 AND o.site_id = $2 AND o.status <> 'cancelled' AND o.created_at >= now() - make_interval(days => $3)
        GROUP BY a.product_id, b.product_id HAVING count(DISTINCT a.order_id) >= 2 ORDER BY n DESC, 1, 2 LIMIT 3000`, [tenantId, siteId, p.days]),
  ]);
  const locs: SlotLoc[] = locRows.rows.map((r: Record<string, unknown>) => {
    const at = spotOf({ rx: r.rx as number | null, ry: r.ry as number | null, rw: r.rw as number | null, rh: r.rh as number | null, bay: r.bay as number | null, rackProps: r.rackProps as Record<string, unknown> | null });
    const cold = r.type === "cold";
    return { id: r.id as string, code: r.code as string, kind: r.type === "pick-bin" || cold ? "pick" : "reserve", pool: cold ? "cold" : "ambient", capacity: Number(r.capacity) || 0, maxKg: Number(r.maxKg) || 0, maxM3: Number(r.maxM3) || 0, x: at?.x ?? null, y: at?.y ?? null, level: (r.level as number | null) ?? null };
  });
  const products: SlotProduct[] = prodRows.rows.map((r: Record<string, unknown>) => {
    const recent = Number(r.recent) * RECENT_NORMALISER, flat = Number(r.flat), ahead = Number(r.ahead);
    const picks = p.mode === "flat" ? flat : p.mode === "recent" ? recent : 0.5 * recent + 0.5 * ahead;
    return { id: r.id as string, sku: r.sku as string, name: r.name as string, picks, units: Number(r.units), weightKg: Number(r.weightKg) || 0, volM3: Number(r.volM3) || 0, storage: r.storage as string };
  });
  const open = openRows.rows as { fromId: string; toId: string; productId: string }[];
  return planSlotting(products, locs, stockRows.rows as SlotStock[], {
    start: geo.start, days: p.days, minSaving: p.minSaving, maxMoves: p.maxMoves, affinityWeight: p.affinity, affinity: pairRows.rows as { a: string; b: string; n: number }[],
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

  /** Slotting moves that are released but not done yet, with the parts of a swap grouped. Completing or cancelling one part does the whole group. */
  app.get("/sites/:siteId/slotting/open", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT t.id, t.number, t.status, t.group_key AS "groupKey", t.reason, fl.code AS "from", tl.code AS "to", l.quantity, p.sku, t.created_at AS "createdAt"
         FROM transfer_orders t JOIN locations fl ON fl.id = t.from_location_id JOIN locations tl ON tl.id = t.to_location_id
         JOIN transfer_lines l ON l.transfer_id = t.id JOIN products p ON p.id = l.product_id
        WHERE t.tenant_id = $1 AND t.site_id = $2 AND t.status IN ('requested','in_transit') AND t.reason LIKE 'Slotting%' ORDER BY t.number`, [u.tenantId, siteId]);
    const groups = new Map<string, { key: string; transferId: string; status: string; moves: { number: string; sku: string; from: string; to: string; quantity: number }[] }>();
    for (const r of rows as { id: string; number: string; status: string; groupKey: string | null; from: string; to: string; quantity: number; sku: string }[]) {
      const key = r.groupKey ?? r.id, g = groups.get(key) ?? { key, transferId: r.id, status: r.status, moves: [] };
      g.moves.push({ number: r.number, sku: r.sku, from: r.from, to: r.to, quantity: r.quantity });
      groups.set(key, g);
    }
    return { groups: [...groups.values()] };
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
      for (const prop of chosen) {
        // The moves of one proposal (the two halves of a swap) share a group: they are completed or cancelled together.
        const groupKey = prop.moves.length > 1 ? `SG-${String(n + 1).padStart(4, "0")}` : undefined;
        for (const m of prop.moves) {
          const number = `SLOT-${String(++n).padStart(4, "0")}`;
          await createTransfer(tx, u, siteId, { number, groupKey, type: "internal", fromLocationId: m.fromLocationId, toLocationId: m.toLocationId, reason: `Slotting (${prop.kind}): ${m.sku} ${m.from} to ${m.to}`.slice(0, 200), lines: [{ productId: m.productId, quantity: m.quantity }] });
          numbers.push(number);
        }
      }
      return reply.code(201).send({ created: numbers.length, numbers, savedM: Math.round(chosen.reduce((s, x) => s + x.savingM, 0) * 10) / 10 });
    });
  });
}
