import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { emit } from "../services/automation.js";
import { confirmLine } from "./pick-tasks.js";
import { routeOrder } from "../services/pick-path.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Wave = Site.extend({ id: Id });

/** The zone code inside a location name (SITE-ZONE-..., SITE-DOCK-nn or ZONEn-bay-level), the same rule the screens use. */
export function zoneOfCode(code: string): string {
  let m: RegExpExecArray | null;
  if (/^[A-Z]+-DOCK-/.test(code)) return "DK";
  if ((m = /^[A-Z]+-([A-Z]+)-/.exec(code))) return m[1];
  if ((m = /^([A-Z]+)\d*-\d+-\d+$/.exec(code))) return m[1];
  return code.split("-")[0] ?? "";
}

const RANK = { low: 0, normal: 1, high: 2, urgent: 3 } as const;
const PRIORITY_RANK = "CASE o.priority WHEN 'urgent' THEN 3 WHEN 'high' THEN 2 WHEN 'normal' THEN 1 ELSE 0 END";
const ELIGIBLE_FILTER = `($3::int IS NULL OR ${PRIORITY_RANK} >= $3) AND ($4::text IS NULL OR lower(o.carrier) = lower($4)) AND ($5::text IS NULL OR lower(o.customer) = lower($5))`;
const PRIORITY = z.enum(["low", "normal", "high", "urgent"]);

interface Geo { zones: { x: number; y: number; w: number; h: number; code: string }[]; start: { x: number; y: number } }
/** The zones drawn on the floor plan and where a walk starts (the first dock door, else the plan's corner). */
async function loadGeo(db: Db | Tx, tenantId: string, siteId: string): Promise<Geo> {
  const items = (await db.query("SELECT kind, x::float8 AS x, y::float8 AS y, w::float8 AS w, h::float8 AS h, label, props FROM layout_items WHERE tenant_id = $1 AND site_id = $2 AND kind IN ('zone','door') ORDER BY label, id", [tenantId, siteId])).rows as { kind: string; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> }[];
  const doors = items.filter((i) => i.kind === "door");
  const door = doors.find((d) => d.props.type === "dock") ?? doors[0];
  return { zones: items.filter((i) => i.kind === "zone").map((z) => ({ x: z.x, y: z.y, w: z.w, h: z.h, code: String(z.props.code ?? z.label ?? "") })).filter((z) => z.code), start: door ? { x: door.x + door.w / 2, y: door.y + door.h / 2 } : { x: 0, y: 0 } };
}
/** Where a stock location is on the floor: the middle of its bay along the rack. Null when it is not placed on the plan. */
function spot(r: Res): { x: number; y: number } | null {
  if (r.rx === null || r.ry === null || r.rw === null || r.rh === null || r.bay === null) return null;
  const bays = Math.max(1, Number(r.rackProps?.bays) || 1), f = (Math.min(r.bay, bays) - 0.5) / bays;
  return r.rw >= r.rh ? { x: r.rx + f * r.rw, y: r.ry + r.rh / 2 } : { x: r.rx + r.rw / 2, y: r.ry + f * r.rh };
}
/** The zone of a location: the one set on its rack, else the drawn zone that contains the rack, else the code in its name. */
function zoneFor(r: Res, g: Geo): string {
  const own = typeof r.rackProps?.zone === "string" ? r.rackProps.zone : "";
  if (own) return own;
  const p = spot(r);
  if (p) { const z = g.zones.find((q) => p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h); if (z) return z.code; }
  return zoneOfCode(r.location);
}

interface Res { id: string; quantity: number; pickedQty: number; sortedQty: number; inventoryId: string; taskId: string; taskNumber: string; slot: number | null; taskStatus: string; orderNumber: string; customer: string; productId: string; sku: string; barcode: string | null; name: string; uom: string; location: string; bay: number | null; rx: number | null; ry: number | null; rw: number | null; rh: number | null; rackProps: Record<string, unknown> | null }
const RES_SQL = `SELECT r.id, r.quantity, r.picked_qty AS "pickedQty", r.sorted_qty AS "sortedQty", r.inventory_id AS "inventoryId", t.id AS "taskId", t.number AS "taskNumber", t.wall_slot AS slot, t.status AS "taskStatus",
    o.number AS "orderNumber", o.customer, p.id AS "productId", p.sku, p.barcode, p.name, p.uom, lo.code AS location, lo.bay, li.x::float8 AS rx, li.y::float8 AS ry, li.w::float8 AS rw, li.h::float8 AS rh, li.props AS "rackProps"
  FROM pick_tasks t JOIN orders o ON o.id = t.order_id JOIN order_lines l ON l.order_id = t.order_id JOIN reservations r ON r.order_line_id = l.id
  JOIN inventory i ON i.id = r.inventory_id JOIN products p ON p.id = i.product_id JOIN locations lo ON lo.id = i.location_id LEFT JOIN layout_items li ON li.id = lo.layout_item_id`;

async function lockWave(tx: Tx, tenantId: string, siteId: string, id: string) {
  const w = (await tx.query("SELECT id, number, kind, status FROM pick_waves WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, tenantId, siteId])).rows[0] as { id: string; number: string; kind: "batch" | "putwall"; status: string } | undefined;
  if (!w) throw notFound("Wave");
  return w;
}
/** A wave is finished when every one of its orders is picked. */
async function closeIfDone(tx: Tx, tenantId: string, waveId: string) {
  const left = (await tx.query("SELECT count(*)::int AS n FROM pick_tasks WHERE wave_id = $1 AND tenant_id = $2 AND status <> 'completed'", [waveId, tenantId])).rows[0].n as number;
  if (left === 0) await tx.query("UPDATE pick_waves SET status = 'completed', completed_at = now() WHERE id = $1 AND tenant_id = $2 AND status = 'open'", [waveId, tenantId]);
}

export function pickWaveRoutes(app: FastifyInstance, db: Db) {
  /** Orders that can still join a wave: allocated, nothing picked yet, not in another wave. Most urgent first, then oldest. Optional filters: minPriority, carrier, customer. */
  app.get("/sites/:siteId/pick-waves/eligible", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const f = z.object({ minPriority: PRIORITY.optional(), carrier: z.string().max(60).optional(), customer: z.string().max(120).optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT o.id AS "orderId", o.number AS "orderNumber", o.customer, o.priority, o.carrier, coalesce(sum(r.quantity), 0)::int AS units, count(DISTINCT lo.code)::int AS locations
         FROM pick_tasks t JOIN orders o ON o.id = t.order_id
         LEFT JOIN order_lines l ON l.order_id = o.id LEFT JOIN reservations r ON r.order_line_id = l.id
         LEFT JOIN inventory i ON i.id = r.inventory_id LEFT JOIN locations lo ON lo.id = i.location_id
        WHERE t.tenant_id = $1 AND t.site_id = $2 AND t.wave_id IS NULL AND t.status = 'queued' AND o.status = 'allocated' AND ${ELIGIBLE_FILTER}
        GROUP BY o.id, t.created_at, t.number ORDER BY ${PRIORITY_RANK} DESC, t.created_at, t.number LIMIT 500`, [u.tenantId, siteId, f.minPriority ? RANK[f.minPriority] : null, f.carrier ?? null, f.customer ?? null]);
    return { orders: rows };
  });

  app.get("/sites/:siteId/pick-waves", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT w.id, w.number, w.kind, w.status, w.created_at AS "createdAt",
              (SELECT count(*)::int FROM pick_tasks t WHERE t.wave_id = w.id) AS orders,
              (SELECT count(*)::int FROM pick_tasks t WHERE t.wave_id = w.id AND t.status = 'completed') AS "ordersDone",
              coalesce((SELECT sum(r.quantity) FROM pick_tasks t JOIN order_lines l ON l.order_id = t.order_id JOIN reservations r ON r.order_line_id = l.id WHERE t.wave_id = w.id), 0)::int AS units,
              coalesce((SELECT sum(r.picked_qty) FROM pick_tasks t JOIN order_lines l ON l.order_id = t.order_id JOIN reservations r ON r.order_line_id = l.id WHERE t.wave_id = w.id), 0)::int AS picked
         FROM pick_waves w WHERE w.tenant_id = $1 AND w.site_id = $2 ORDER BY w.created_at DESC, w.number DESC LIMIT 100`, [u.tenantId, siteId]);
    return { waves: rows };
  });

  /** Group orders into a wave. Name the orders, or let it take the oldest eligible ones. */
  app.post("/sites/:siteId/pick-waves", async (req, reply) => {
    const u = requirePermission(req, "order.release");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ kind: z.enum(["batch", "putwall"]), orderIds: z.array(Id).min(1).max(200).optional(), maxOrders: z.number().int().min(1).max(200).default(20), minPriority: PRIORITY.optional(), carrier: z.string().trim().max(60).optional(), customer: z.string().trim().max(120).optional() }).parse(req.body);
    return withTx(db, async (tx) => {
      const rows = (await tx.query(
        `SELECT t.id, o.id AS "orderId" FROM pick_tasks t JOIN orders o ON o.id = t.order_id
          WHERE t.tenant_id = $1 AND t.site_id = $2 AND t.wave_id IS NULL AND t.status = 'queued' AND o.status = 'allocated' AND ($6::uuid[] IS NULL OR o.id = ANY($6::uuid[])) AND ${ELIGIBLE_FILTER}
          ORDER BY ${PRIORITY_RANK} DESC, t.created_at, t.number LIMIT $7 FOR UPDATE OF t`, [u.tenantId, siteId, b.minPriority ? RANK[b.minPriority] : null, b.carrier ?? null, b.customer ?? null, b.orderIds ?? null, b.orderIds ? b.orderIds.length : b.maxOrders])).rows as { id: string; orderId: string }[];
      if (b.orderIds && rows.length !== new Set(b.orderIds).size) throw new HttpError(422, "not_eligible", "Some of these orders cannot join a wave: they must be allocated, not started and not in another wave.");
      if (rows.length === 0) throw new HttpError(422, "no_orders", "No allocated order is waiting for a wave.");
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`wave:${u.tenantId}`]);
      const n = ((await tx.query("SELECT count(*)::int AS n FROM pick_waves WHERE tenant_id = $1", [u.tenantId])).rows[0].n as number) + 1;
      const number = `WAVE-${String(n).padStart(4, "0")}`;
      const id = (await tx.query("INSERT INTO pick_waves(tenant_id, site_id, number, kind, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id", [u.tenantId, siteId, number, b.kind, u.id])).rows[0].id as string;
      for (const [i, r] of rows.entries()) await tx.query("UPDATE pick_tasks SET wave_id = $2, wall_slot = $3 WHERE id = $1", [r.id, id, i + 1]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "pick_wave.created", entity: number, details: { kind: b.kind, orders: rows.length, ...(b.minPriority ? { minPriority: b.minPriority } : {}), ...(b.carrier ? { carrier: b.carrier } : {}), ...(b.customer ? { customer: b.customer } : {}) } });
      return reply.code(201).send({ id, number, orders: rows.length });
    });
  });

  /** One wave with its aggregated pick list (by location), its orders and slots, and the progress and owner of each zone. */
  app.get("/sites/:siteId/pick-waves/:id", async (req) => {
    const u = requireAuth(req);
    const { siteId, id } = Wave.parse(req.params);
    requireSite(u, siteId);
    const w = (await db.query("SELECT id, number, kind, status, created_at AS \"createdAt\" FROM pick_waves WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [id, u.tenantId, siteId])).rows[0];
    if (!w) throw notFound("Wave");
    const res = (await db.query(`${RES_SQL} WHERE t.wave_id = $1 AND t.tenant_id = $2 ORDER BY lo.code, p.sku, t.created_at, r.id`, [id, u.tenantId])).rows as Res[];
    const claims = (await db.query("SELECT zone, assignee_key AS \"assigneeKey\", assignee_name AS \"assigneeName\" FROM pick_wave_zones WHERE wave_id = $1 AND tenant_id = $2", [id, u.tenantId])).rows as { zone: string; assigneeKey: string; assigneeName: string }[];
    const geo = await loadGeo(db, u.tenantId, siteId);
    const lines = new Map<string, { inventoryId: string; productId: string; sku: string; barcode: string | null; name: string; uom: string; location: string; zone: string; step: number; quantity: number; picked: number; parts: { order: string; slot: number | null; quantity: number; picked: number }[] }>();
    for (const r of res) {
      const l = lines.get(r.inventoryId) ?? { inventoryId: r.inventoryId, productId: r.productId, sku: r.sku, barcode: r.barcode, name: r.name, uom: r.uom, location: r.location, zone: zoneFor(r, geo), step: 0, quantity: 0, picked: 0, parts: [] };
      l.quantity += r.quantity; l.picked += r.pickedQty;
      l.parts.push({ order: r.orderNumber, slot: r.slot, quantity: r.quantity, picked: r.pickedQty });
      lines.set(r.inventoryId, l);
    }
    // Walking order: one route over the whole wave, so a picker working one zone still follows it.
    const at = new Map<string, Res>();
    for (const r of res) if (!at.has(r.inventoryId)) at.set(r.inventoryId, r);
    const walk = routeOrder([...at.values()].map((r) => ({ key: r.inventoryId, code: r.location, x: spot(r)?.x ?? null, y: spot(r)?.y ?? null })), geo.start);
    walk.forEach((k, i) => { const l = lines.get(k); if (l) l.step = i + 1; });
    const orders = new Map<string, { taskId: string; order: string; customer: string; slot: number | null; status: string; lines: { productId: string; sku: string; barcode: string | null; name: string; quantity: number; picked: number; sorted: number }[] }>();
    for (const r of res) {
      const o = orders.get(r.taskId) ?? { taskId: r.taskId, order: r.orderNumber, customer: r.customer, slot: r.slot, status: r.taskStatus, lines: [] };
      const l = o.lines.find((x) => x.productId === r.productId);
      if (l) { l.quantity += r.quantity; l.picked += r.pickedQty; l.sorted += r.sortedQty; } else o.lines.push({ productId: r.productId, sku: r.sku, barcode: r.barcode, name: r.name, quantity: r.quantity, picked: r.pickedQty, sorted: r.sortedQty });
      orders.set(r.taskId, o);
    }
    const zones = [...new Set([...lines.values()].map((l) => l.zone))].sort().map((z) => {
      const ls = [...lines.values()].filter((l) => l.zone === z), c = claims.find((x) => x.zone === z);
      return { zone: z, units: ls.reduce((s, l) => s + l.quantity, 0), picked: ls.reduce((s, l) => s + l.picked, 0), assigneeKey: c?.assigneeKey ?? null, assigneeName: c?.assigneeName ?? null };
    });
    return { wave: w, lines: [...lines.values()].sort((a, b) => a.step - b.step), orders: [...orders.values()].sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0)), zones };
  });

  /**
   * Record how many units of one stock row were taken for the whole wave. The units are shared between the orders in the order they were released.
   * Batch waves finish each order as soon as its units are taken; put-wall waves keep the units in the tote until they are sorted.
   */
  app.post("/sites/:siteId/pick-waves/:id/pick", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Wave.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ inventoryId: Id, quantity: z.number().int().min(0).max(10_000_000), key: z.string().min(1).max(80).optional(), shortReason: z.enum(["not_found", "damaged", "location_empty", "other"]).optional() }).parse(req.body);
    return withTx(db, async (tx) => {
      const w = await lockWave(tx, u.tenantId, siteId, id);
      if (w.status !== "open") throw conflict("wave_closed", "This wave is closed.");
      const rs = (await tx.query(`${RES_SQL} WHERE t.wave_id = $1 AND t.tenant_id = $2 AND r.inventory_id = $3 ORDER BY t.created_at, t.number, r.id FOR UPDATE OF r, t`, [id, u.tenantId, b.inventoryId])).rows as Res[];
      if (!rs.length) throw notFound("Pick line");
      const zone = zoneFor(rs[0], await loadGeo(tx, u.tenantId, siteId));
      const claim = (await tx.query("SELECT assignee_key, assignee_name FROM pick_wave_zones WHERE wave_id = $1 AND zone = $2", [id, zone])).rows[0];
      if (claim && b.key && claim.assignee_key !== b.key) throw conflict("zone_taken", `Zone ${zone} is being picked by ${claim.assignee_name}.`);
      const fixed = rs.filter((r) => r.taskStatus === "completed").reduce((s, r) => s + r.pickedQty, 0);
      const total = rs.reduce((s, r) => s + r.quantity, 0);
      const want = Math.min(b.quantity, total);
      if (want < fixed) throw conflict("already_picked", "Some of these units belong to orders that are already finished.");
      let left = want - fixed;
      let changed = 0;
      for (const r of rs) {
        if (r.taskStatus === "completed") continue;
        const target = Math.min(r.quantity, left);
        left -= target;
        if (target === r.pickedQty) continue;
        if (target < r.sortedQty) throw conflict("already_sorted", "Some of these units are already sorted into an order slot.");
        changed++;
        if (w.kind === "batch") await confirmLine(tx, { tenantId: u.tenantId, userId: u.id, siteId, taskId: r.taskId, lineId: r.id, quantity: target, fromWave: true });
        else {
          await tx.query("UPDATE reservations SET picked_qty = $2 WHERE id = $1", [r.id, target]);
          await tx.query("UPDATE pick_tasks SET status = 'in_progress', started_at = coalesce(started_at, now()) WHERE id = $1 AND status IN ('queued','paused')", [r.taskId]);
        }
      }
      if (b.shortReason && want < total) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "pick.short", entity: w.number, details: { sku: rs[0].sku, location: rs[0].location, picked: want, wanted: total, reason: b.shortReason } });
      await closeIfDone(tx, u.tenantId, id);
      return { picked: want, changedOrders: changed };
    });
  });

  /** Put-wall: put units of a product into an order's slot. The order is picked when its slot holds everything. */
  app.post("/sites/:siteId/pick-waves/:id/sort", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Wave.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ taskId: Id, productId: Id, quantity: z.number().int().min(1).max(10_000).default(1) }).parse(req.body);
    return withTx(db, async (tx) => {
      const w = await lockWave(tx, u.tenantId, siteId, id);
      if (w.kind !== "putwall") throw conflict("not_put_wall", "Only put-wall waves are sorted.");
      if (w.status !== "open") throw conflict("wave_closed", "This wave is closed.");
      const rs = (await tx.query(`${RES_SQL} WHERE t.id = $1 AND t.wave_id = $2 AND t.tenant_id = $3 ORDER BY r.id FOR UPDATE OF r, t`, [b.taskId, id, u.tenantId])).rows as Res[];
      if (!rs.length) throw notFound("Order in this wave");
      if (rs[0].taskStatus === "completed") throw conflict("order_done", "This order is already complete.");
      let left = b.quantity;
      for (const r of rs.filter((x) => x.productId === b.productId)) {
        const room = r.pickedQty - r.sortedQty, put = Math.min(room, left);
        if (put > 0) { await tx.query("UPDATE reservations SET sorted_qty = sorted_qty + $2 WHERE id = $1", [r.id, put]); r.sortedQty += put; left -= put; }
      }
      if (left > 0) throw conflict("nothing_to_sort", "No picked units of this product are waiting for this order.");
      const done = rs.every((r) => r.sortedQty === r.quantity);
      if (done) {
        await tx.query("UPDATE reservations SET picked = true WHERE order_line_id IN (SELECT l.id FROM order_lines l JOIN pick_tasks t ON t.order_id = l.order_id WHERE t.id = $1)", [b.taskId]);
        await tx.query("UPDATE orders SET status = 'picked' WHERE id = (SELECT order_id FROM pick_tasks WHERE id = $1)", [b.taskId]);
        await tx.query("UPDATE pick_tasks SET status = 'completed', started_at = coalesce(started_at, now()) WHERE id = $1", [b.taskId]);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.picked", entity: rs[0].orderNumber, details: { task: rs[0].taskNumber, wave: w.number, slot: rs[0].slot } });
        await emit(tx, u.tenantId, "pick_line.confirmed", { task: rs[0].taskNumber, order: rs[0].orderNumber, completed: true });
        await closeIfDone(tx, u.tenantId, id);
      }
      return { slot: rs[0].slot, orderComplete: done };
    });
  });

  /** Zone picking: a picker takes one zone of the wave. Taking a zone someone else has is refused. */
  app.post("/sites/:siteId/pick-waves/:id/zones", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Wave.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ zone: z.string().trim().min(1).max(20), key: z.string().min(1).max(80), name: z.string().trim().min(1).max(200) }).parse(req.body);
    return withTx(db, async (tx) => {
      const w = await lockWave(tx, u.tenantId, siteId, id);
      if (w.status !== "open") throw conflict("wave_closed", "This wave is closed.");
      const r = await tx.query("INSERT INTO pick_wave_zones(tenant_id, wave_id, zone, assignee_key, assignee_name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (wave_id, zone) DO UPDATE SET assignee_name = EXCLUDED.assignee_name WHERE pick_wave_zones.assignee_key = EXCLUDED.assignee_key RETURNING zone", [u.tenantId, id, b.zone, b.key, b.name]);
      if (!r.rowCount) throw conflict("zone_taken", "Someone else has this zone.");
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "pick_wave.zone_claimed", entity: w.number, details: { zone: b.zone, by: b.name } });
      return { ok: true };
    });
  });

  /** Break a wave up again. Only possible while nothing has been picked; the orders go back to normal pick tasks. */
  app.post("/sites/:siteId/pick-waves/:id/cancel", async (req) => {
    const u = requirePermission(req, "order.release");
    const { siteId, id } = Wave.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const w = await lockWave(tx, u.tenantId, siteId, id);
      if (w.status !== "open") throw conflict("wave_closed", "This wave is closed.");
      const started = (await tx.query("SELECT count(*)::int AS n FROM pick_tasks t JOIN order_lines l ON l.order_id = t.order_id JOIN reservations r ON r.order_line_id = l.id WHERE t.wave_id = $1 AND (r.picked_qty > 0 OR t.status = 'completed')", [id])).rows[0].n as number;
      if (started) throw conflict("wave_started", "Picking has started, so this wave cannot be cancelled.");
      await tx.query("UPDATE pick_tasks SET wave_id = NULL, wall_slot = NULL WHERE wave_id = $1 AND tenant_id = $2", [id, u.tenantId]);
      await tx.query("UPDATE pick_waves SET status = 'cancelled' WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "pick_wave.cancelled", entity: w.number });
      return { status: "cancelled" };
    });
  });
}
