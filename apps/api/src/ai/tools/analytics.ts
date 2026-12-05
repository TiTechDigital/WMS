import { z } from "zod";
import { defineTool, pickSites, type Ref, type ToolContext } from "./registry.js";

const Site = z.string().trim().max(40).optional().describe("Warehouse code or name. Leave out to look at all the person's warehouses.");
const Limit = (def: number, max: number) => z.number().int().min(1).max(max).default(def);
const OUT = ["Shipment", "Pick line", "Pick task"];
const productRef = (sku: string, name: string): Ref => ({ type: "product", label: `${sku} · ${name}`, module: "products" });

export const getStockMovements = defineTool({
  name: "get_stock_movements",
  description: "The stock ledger: every change to on-hand stock with reason, reference (order, receipt…), who did it and the balance after. Filter by SKU, location, reason (e.g. Receipt, Shipment, Transfer in, Transfer out, Adjustment) and period.",
  schema: z.object({ sku: z.string().trim().max(40).optional(), locationCode: z.string().trim().max(40).optional(), reason: z.string().trim().max(60).optional(), days: z.number().int().min(1).max(365).default(7), site: Site, limit: Limit(30, 100) }),
  modules: ["ledger"],
  async run(ctx, { sku, locationCode, reason, days, site, limit }) {
    const sites = pickSites(ctx, site);
    const args = [ctx.user.tenantId, sites, ctx.now(), days, sku ?? null, locationCode ?? null, reason ?? null];
    const where = `l.tenant_id = $1 AND l.site_id = ANY($2::uuid[]) AND l.created_at > $3::timestamptz - make_interval(days => $4)
       AND ($5::text IS NULL OR lower(p.sku) = lower($5)) AND ($6::text IS NULL OR lower(lo.code) = lower($6)) AND ($7::text IS NULL OR lower(l.reason) = lower($7))`;
    const from = `FROM ledger l JOIN products p ON p.id = l.product_id JOIN locations lo ON lo.id = l.location_id LEFT JOIN users u ON u.id = l.actor_user_id`;
    const rows = (await ctx.db.query(`SELECT l.created_at AS at, p.sku, p.name, lo.code AS location, l.lot, l.delta, l.balance, l.reason, l.ref, u.name AS "by" ${from} WHERE ${where} ORDER BY l.id DESC LIMIT $8`, [...args, limit])).rows;
    const sum = (await ctx.db.query(`SELECT count(*)::int AS movements, COALESCE(sum(l.delta) FILTER (WHERE l.delta > 0),0)::int AS "unitsIn", COALESCE(-sum(l.delta) FILTER (WHERE l.delta < 0),0)::int AS "unitsOut" ${from} WHERE ${where}`, args)).rows[0];
    return { data: { movements: rows, summaryForPeriod: sum, shown: rows.length, periodDays: days } };
  },
});

async function windowStats(ctx: ToolContext, sites: string[], from: Date, to: Date) {
  const a = [ctx.user.tenantId, sites, from, to];
  const m = (await ctx.db.query(
    `SELECT count(*)::int AS movements, COALESCE(sum(delta) FILTER (WHERE reason = 'Receipt'),0)::int AS "unitsReceived", COALESCE(-sum(delta) FILTER (WHERE reason = ANY($5::text[])),0)::int AS "unitsShipped"
       FROM ledger WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND created_at >= $3 AND created_at < $4`, [...a, OUT])).rows[0];
  const o = (await ctx.db.query(
    `SELECT count(*) FILTER (WHERE created_at >= $3 AND created_at < $4)::int AS "ordersCreated", count(*) FILTER (WHERE shipped_at >= $3 AND shipped_at < $4)::int AS "ordersShipped"
       FROM orders WHERE tenant_id = $1 AND site_id = ANY($2::uuid[])`, a)).rows[0];
  const r = (await ctx.db.query(`SELECT count(*)::int AS n FROM inbound_orders WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND status = 'received' AND created_at >= $3 AND created_at < $4`, a)).rows[0];
  return { ...m, ...o, inboundCreatedAndReceived: r.n, from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export const getWarehouseAnalytics = defineTool({
  name: "get_warehouse_analytics",
  description: "Computed analytics from the ledger and stock. metric: top_movers (most active products in the last `days`, default 7), dormant_products (stock but no movement for `days`, default 90), period_comparison (this month so far vs last month, same span and full), location_utilization (fullest locations vs capacity), discrepancies (cycle-count variances and pending adjustments over `days`, default 90).",
  schema: z.object({ metric: z.enum(["top_movers", "dormant_products", "period_comparison", "location_utilization", "discrepancies"]), days: z.number().int().min(1).max(730).optional(), site: Site, limit: Limit(15, 40) }),
  modules: ["analytics", "dashboard", "insights", "reports"],
  async run(ctx, { metric, days, site, limit }) {
    const sites = pickSites(ctx, site);
    const t = ctx.user.tenantId, now = ctx.now();
    if (metric === "top_movers") {
      const d = days ?? 7;
      const rows = (await ctx.db.query(
        `SELECT p.sku, p.name, count(*)::int AS movements, COALESCE(sum(l.delta) FILTER (WHERE l.delta > 0),0)::int AS "unitsIn", COALESCE(-sum(l.delta) FILTER (WHERE l.delta < 0),0)::int AS "unitsOut"
           FROM ledger l JOIN products p ON p.id = l.product_id WHERE l.tenant_id = $1 AND l.site_id = ANY($2::uuid[]) AND l.created_at > $3::timestamptz - make_interval(days => $4)
          GROUP BY p.sku, p.name ORDER BY sum(abs(l.delta)) DESC, p.sku LIMIT $5`, [t, sites, now, d, limit])).rows;
      return { data: { metric, periodDays: d, products: rows }, refs: rows.slice(0, 6).map((r) => productRef(r.sku, r.name)) };
    }
    if (metric === "dormant_products") {
      const d = days ?? 90;
      const rows = (await ctx.db.query(
        `SELECT p.sku, p.name, s.units AS "onHand", m.last_at AS "lastMovement", CASE WHEN m.last_at IS NULL THEN NULL ELSE floor(extract(epoch FROM ($3::timestamptz - m.last_at)) / 86400)::int END AS "daysIdle"
           FROM products p JOIN (SELECT product_id, sum(total)::int AS units FROM inventory WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) GROUP BY product_id HAVING sum(total) > 0) s ON s.product_id = p.id
           LEFT JOIN (SELECT product_id, max(created_at) AS last_at FROM ledger WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) GROUP BY product_id) m ON m.product_id = p.id
          WHERE p.tenant_id = $1 AND (m.last_at IS NULL OR m.last_at < $3::timestamptz - make_interval(days => $4)) ORDER BY m.last_at NULLS FIRST, s.units DESC LIMIT $5`, [t, sites, now, d, limit])).rows;
      return { data: { metric, inactiveForDays: d, products: rows, note: "lastMovement null means the ledger has no record of this product moving." }, refs: rows.slice(0, 6).map((r) => productRef(r.sku, r.name)) };
    }
    if (metric === "period_comparison") {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const elapsed = now.getTime() - start.getTime();
      const prevSame = new Date(Math.min(prevStart.getTime() + elapsed, start.getTime()));
      const [thisMonth, lastSameSpan, lastFull] = await Promise.all([windowStats(ctx, sites, start, now), windowStats(ctx, sites, prevStart, prevSame), windowStats(ctx, sites, prevStart, start)]);
      return { data: { metric, thisMonthSoFar: thisMonth, lastMonthSameSpan: lastSameSpan, lastMonthFull: lastFull, note: "Compare thisMonthSoFar with lastMonthSameSpan for a fair like-for-like view." } };
    }
    if (metric === "location_utilization") {
      const rows = (await ctx.db.query(
        `SELECT l.code AS location, l.type, s.code AS site, l.capacity, COALESCE(u.q,0)::int AS "onHand", round(100.0 * COALESCE(u.q,0) / l.capacity, 1) AS "utilizationPct"
           FROM locations l JOIN sites s ON s.id = l.site_id LEFT JOIN (SELECT location_id, sum(total) AS q FROM inventory WHERE tenant_id = $1 GROUP BY location_id) u ON u.location_id = l.id
          WHERE l.tenant_id = $1 AND l.site_id = ANY($2::uuid[]) AND l.capacity > 0 ORDER BY COALESCE(u.q,0)::numeric / l.capacity DESC, l.code LIMIT $3`, [t, sites, limit])).rows;
      const agg = (await ctx.db.query(
        `SELECT count(*)::int AS locations, COALESCE(sum(l.capacity),0)::int AS capacity, COALESCE(sum(COALESCE(u.q,0)),0)::int AS "onHand"
           FROM locations l LEFT JOIN (SELECT location_id, sum(total) AS q FROM inventory WHERE tenant_id = $1 GROUP BY location_id) u ON u.location_id = l.id WHERE l.tenant_id = $1 AND l.site_id = ANY($2::uuid[]) AND l.capacity > 0`, [t, sites])).rows[0];
      return { data: { metric, fullest: rows, overall: { ...agg, utilizationPct: agg.capacity ? Math.round((1000 * agg.onHand) / agg.capacity) / 10 : null } }, refs: rows.slice(0, 5).map((r): Ref => ({ type: "location", label: r.location, module: "locations" })) };
    }
    const d = days ?? 90;
    const variances = (await ctx.db.query(
      `SELECT cs.number AS sheet, cs.status, p.sku, lo.code AS location, cl.expected, cl.counted, cl.counted - cl.expected AS variance
         FROM count_lines cl JOIN count_sheets cs ON cs.id = cl.sheet_id JOIN inventory i ON i.id = cl.inventory_id JOIN products p ON p.id = i.product_id JOIN locations lo ON lo.id = i.location_id
        WHERE cs.tenant_id = $1 AND cs.site_id = ANY($2::uuid[]) AND cs.created_at > $3::timestamptz - make_interval(days => $4) AND cl.counted IS NOT NULL AND cl.counted <> cl.expected
        ORDER BY abs(cl.counted - cl.expected) DESC, cs.number LIMIT $5`, [t, sites, now, d, limit])).rows;
    const pend = (await ctx.db.query(`SELECT count(*)::int AS n, COALESCE(sum(delta),0)::int AS units FROM adjustments WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND status = 'pending'`, [t, sites])).rows[0];
    return { data: { metric, periodDays: d, countVariances: variances, pendingAdjustments: pend, note: variances.length ? undefined : "No count differences were recorded in this period." }, refs: variances.slice(0, 5).map((r) => ({ type: "product" as const, label: r.sku, module: "cycle-counts" as const })) };
  },
});

export const getReplenishmentCandidates = defineTool({
  name: "get_replenishment_candidates",
  description: "Products whose pick-bin stock is below the product's minimum while reserve stock (pallet, bulk, cold) is available, with the suggested source location, destination pick location and quantity (up to the product's maximum, or twice the minimum when no maximum is set). Use this for 'what should be replenished'. Moving stock is proposed separately with propose_replenishment.",
  schema: z.object({ site: Site, limit: Limit(15, 30) }),
  modules: ["planning", "inventory"],
  async run(ctx, { site, limit }) {
    const sites = pickSites(ctx, site);
    const rows = (await ctx.db.query(
      `SELECT * FROM (
         SELECT p.sku, p.name, p.min_stock AS "minStock", p.max_stock AS "maxStock", s.code AS site, st.pick_qty AS "pickBinUnits", st.reserve_qty AS "reserveUnits",
                (SELECT l.code FROM inventory i JOIN locations l ON l.id = i.location_id WHERE i.tenant_id = p.tenant_id AND i.site_id = st.site_id AND i.product_id = p.id AND l.type = 'pick-bin' AND i.hold IS NULL ORDER BY i.total DESC, l.code LIMIT 1) AS "toLocation",
                src.code AS "fromLocation", src.free AS "freeAtSource",
                LEAST(src.free, GREATEST(CASE WHEN p.max_stock > 0 THEN p.max_stock ELSE p.min_stock * 2 END - st.pick_qty, 0))::int AS "suggestedQuantity"
           FROM (SELECT i.site_id, i.product_id,
                        COALESCE(sum(i.total) FILTER (WHERE l.type = 'pick-bin' AND i.hold IS NULL), 0)::int AS pick_qty,
                        COALESCE(sum(i.total - i.reserved) FILTER (WHERE l.type IN ('pallet','bulk','cold') AND i.hold IS NULL AND l.status = 'active'), 0)::int AS reserve_qty
                   FROM inventory i JOIN locations l ON l.id = i.location_id WHERE i.tenant_id = $1 AND i.site_id = ANY($2::uuid[]) GROUP BY i.site_id, i.product_id) st
           JOIN products p ON p.id = st.product_id JOIN sites s ON s.id = st.site_id
           JOIN LATERAL (SELECT l.code, (i.total - i.reserved) AS free FROM inventory i JOIN locations l ON l.id = i.location_id
                          WHERE i.tenant_id = p.tenant_id AND i.site_id = st.site_id AND i.product_id = p.id AND l.type IN ('pallet','bulk','cold') AND l.status = 'active' AND i.hold IS NULL AND i.total - i.reserved > 0
                          ORDER BY i.expires_at NULLS LAST, i.total - i.reserved DESC LIMIT 1) src ON true
          WHERE p.tenant_id = $1 AND p.status = 'active' AND p.min_stock > 0 AND st.pick_qty < p.min_stock) x
        WHERE "toLocation" IS NOT NULL AND "suggestedQuantity" > 0 ORDER BY ("pickBinUnits" = 0) DESC, "minStock" - "pickBinUnits" DESC, sku LIMIT $3`, [ctx.user.tenantId, sites, limit])).rows;
    return { data: { candidates: rows, count: rows.length, basis: "Pick-bin units below the product minimum, with free reserve stock available (earliest expiry first)." }, refs: rows.slice(0, 6).map((r) => productRef(r.sku, r.name)) };
  },
});

export const getSlottingSuggestions = defineTool({
  name: "get_slotting_suggestions",
  description: "Products that are picked often but are stored only in reserve locations (pallet, bulk, cold) with no pick-bin stock: candidates to move closer to the picking area. Ranked by units picked over the last `days` (default 30).",
  schema: z.object({ days: z.number().int().min(7).max(180).default(30), site: Site, limit: Limit(15, 30) }),
  modules: ["planning", "inventory"],
  async run(ctx, { days, site, limit }) {
    const sites = pickSites(ctx, site);
    const rows = (await ctx.db.query(
      `SELECT p.sku, p.name, a.units AS "unitsPicked", a.lines AS "pickLines", st.reserve_units AS "reserveUnits", st.reserve_locations AS "reserveLocations"
         FROM (SELECT product_id, -sum(delta)::int AS units, count(*)::int AS lines FROM ledger WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND delta < 0 AND reason = ANY($5::text[]) AND created_at > $3::timestamptz - make_interval(days => $4) GROUP BY product_id) a
         JOIN products p ON p.id = a.product_id
         JOIN (SELECT i.product_id, sum(i.total)::int AS reserve_units, (array_agg(DISTINCT l.code))[1:3] AS reserve_locations
                 FROM inventory i JOIN locations l ON l.id = i.location_id WHERE i.tenant_id = $1 AND i.site_id = ANY($2::uuid[]) AND i.total > 0 GROUP BY i.product_id
               HAVING bool_and(l.type <> 'pick-bin')) st ON st.product_id = p.id
        ORDER BY a.units DESC, p.sku LIMIT $6`, [ctx.user.tenantId, sites, ctx.now(), days, OUT, limit])).rows;
    return { data: { candidates: rows, periodDays: days, basis: "Units that left stock for orders in the period; stored only outside pick-bin locations." }, refs: rows.slice(0, 6).map((r) => productRef(r.sku, r.name)) };
  },
});

export const getWaveCandidates = defineTool({
  name: "get_wave_candidates",
  description: "Allocated orders that are ready to pick, grouped by the warehouse zone where most of their units are reserved, to propose picking waves (zone = the part of the location code before the first dash).",
  schema: z.object({ site: Site, maxOrdersPerWave: z.number().int().min(2).max(40).default(10) }),
  modules: ["planning", "picking", "orders"],
  async run(ctx, { site, maxOrdersPerWave }) {
    const sites = pickSites(ctx, site);
    const rows = (await ctx.db.query(
      `SELECT o.number, o.priority, s.code AS site, split_part(l.code, '-', 1) AS zone, sum(r.quantity)::int AS units, count(*)::int AS lines
         FROM orders o JOIN sites s ON s.id = o.site_id JOIN order_lines ol ON ol.order_id = o.id JOIN reservations r ON r.order_line_id = ol.id JOIN inventory i ON i.id = r.inventory_id JOIN locations l ON l.id = i.location_id
        WHERE o.tenant_id = $1 AND o.site_id = ANY($2::uuid[]) AND o.status = 'allocated' AND r.picked = false GROUP BY o.number, o.priority, s.code, split_part(l.code, '-', 1)`, [ctx.user.tenantId, sites])).rows as { number: string; priority: string; site: string; zone: string; units: number; lines: number }[];
    const byOrder = new Map<string, typeof rows>();
    for (const r of rows) byOrder.set(`${r.site}|${r.number}`, [...(byOrder.get(`${r.site}|${r.number}`) ?? []), r]);
    const groups = new Map<string, { site: string; zone: string; orders: { number: string; priority: string; units: number; zones: number }[] }>();
    for (const parts of byOrder.values()) {
      const main = [...parts].sort((a, b) => b.units - a.units || a.zone.localeCompare(b.zone))[0];
      const key = `${main.site}|${main.zone}`;
      const g = groups.get(key) ?? { site: main.site, zone: main.zone, orders: [] };
      g.orders.push({ number: main.number, priority: main.priority, units: parts.reduce((n, p) => n + p.units, 0), zones: parts.length });
      groups.set(key, g);
    }
    const waves = [...groups.values()].sort((a, b) => b.orders.length - a.orders.length).map((g) => ({
      site: g.site, zone: g.zone, orderCount: g.orders.length, units: g.orders.reduce((n, o) => n + o.units, 0), urgent: g.orders.filter((o) => o.priority === "urgent" || o.priority === "high").length,
      suggestedWaves: Math.ceil(g.orders.length / maxOrdersPerWave), orders: g.orders.slice(0, maxOrdersPerWave).map((o) => ({ number: o.number, priority: o.priority, units: o.units, otherZones: o.zones - 1 })),
    }));
    return { data: { waves, allocatedOrders: byOrder.size, note: "An order is grouped by the zone holding most of its units; orders touching other zones are marked otherZones." }, refs: waves.flatMap((w) => w.orders.slice(0, 2)).slice(0, 6).map((o): Ref => ({ type: "order", label: o.number, module: "orders" })) };
  },
});
