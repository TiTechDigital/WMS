import { z } from "zod";
import { defineTool, like, pickSites, type Ref } from "./registry.js";

const Site = z.string().trim().max(40).optional().describe("Warehouse code or name. Leave out to look at all the person's warehouses.");
const Limit = (def: number, max: number) => z.number().int().min(1).max(max).default(def);

export const getInboundOrders = defineTool({
  name: "get_inbound_orders",
  description: "Inbound deliveries (ASNs / purchase receipts): what is expected, being received, received or cancelled. By default only open ones (expected, receiving). 'overdue' means the expected date has passed and it is not yet received.",
  schema: z.object({ status: z.enum(["expected", "receiving", "received", "cancelled"]).optional(), number: z.string().trim().max(40).optional(), supplier: z.string().trim().max(80).optional(), overdueOnly: z.boolean().default(false), site: Site, limit: Limit(20, 40) }),
  modules: ["inbound"],
  async run(ctx, { status, number, supplier, overdueOnly, site, limit }) {
    const sites = pickSites(ctx, site);
    const { rows } = await ctx.db.query(
      `SELECT * FROM (
         SELECT o.number, o.po_number AS "poNumber", o.supplier, o.status, o.expected_at AS "expectedAt", s.code AS site,
                (o.status IN ('expected','receiving') AND o.expected_at IS NOT NULL AND o.expected_at < $2::timestamptz) AS overdue,
                sum(l.expected_qty)::int AS "unitsExpected", sum(l.received_qty)::int AS "unitsReceived", count(*)::int AS lines,
                (array_agg(json_build_object('sku', p.sku, 'name', p.name, 'expected', l.expected_qty, 'received', l.received_qty) ORDER BY p.sku))[1:5] AS "firstLines"
           FROM inbound_orders o JOIN inbound_lines l ON l.inbound_id = o.id JOIN products p ON p.id = l.product_id JOIN sites s ON s.id = o.site_id
          WHERE o.tenant_id = $1 AND o.site_id = ANY($3::uuid[])
            AND (CASE WHEN $4::text IS NOT NULL THEN o.status = $4 WHEN $5::text IS NOT NULL THEN true ELSE o.status IN ('expected','receiving') END)
            AND ($5::text IS NULL OR lower(o.number) = lower($5) OR lower(o.po_number) = lower($5)) AND ($6::text IS NULL OR o.supplier ILIKE $6)
          GROUP BY o.id, s.code) x
        WHERE ($7 = false OR overdue) ORDER BY "expectedAt" NULLS LAST, number LIMIT $8`, [ctx.user.tenantId, ctx.now(), sites, status ?? null, number ?? null, supplier ? like(supplier) : null, overdueOnly, limit]);
    return { data: { inbound: rows, count: rows.length, overdue: rows.filter((r) => r.overdue).length }, refs: rows.slice(0, 6).map((r): Ref => ({ type: "inbound", label: r.number, module: "inbound" })) };
  },
});

export const getOutboundOrders = defineTool({
  name: "get_outbound_orders",
  description: "Customer orders. By default open ones (new, allocated, picked). 'blocked' means a new order that cannot be allocated because available stock is short for at least one line; shortLines says which. Orders also carry priority and age in hours.",
  schema: z.object({ status: z.enum(["new", "allocated", "picked", "shipped", "cancelled"]).optional(), number: z.string().trim().max(40).optional(), customer: z.string().trim().max(80).optional(), blockedOnly: z.boolean().default(false), site: Site, limit: Limit(20, 40) }),
  modules: ["orders", "outbound", "picking", "shipping"],
  async run(ctx, { status, number, customer, blockedOnly, site, limit }) {
    const sites = pickSites(ctx, site);
    const { rows } = await ctx.db.query(
      `SELECT * FROM (
         SELECT o.number, o.customer, o.status, o.priority, s.code AS site, o.created_at AS "createdAt", o.shipped_at AS "shippedAt",
                floor(extract(epoch FROM ($2::timestamptz - o.created_at)) / 3600)::int AS "ageHours",
                (SELECT count(*)::int FROM order_lines x WHERE x.order_id = o.id) AS lines,
                (SELECT sum(x.quantity)::int FROM order_lines x WHERE x.order_id = o.id) AS units,
                CASE WHEN o.status = 'new' THEN (
                  SELECT json_agg(json_build_object('sku', p.sku, 'needed', ol.quantity, 'available', COALESCE(av.q, 0)) ORDER BY p.sku)
                    FROM order_lines ol JOIN products p ON p.id = ol.product_id
                    LEFT JOIN LATERAL (SELECT sum(i.total - i.reserved) AS q FROM inventory i JOIN locations l ON l.id = i.location_id
                                        WHERE i.product_id = ol.product_id AND i.tenant_id = o.tenant_id AND i.site_id = o.site_id AND i.hold IS NULL AND l.status = 'active') av ON true
                   WHERE ol.order_id = o.id AND COALESCE(av.q, 0) < ol.quantity) END AS "shortLines"
           FROM orders o JOIN sites s ON s.id = o.site_id
          WHERE o.tenant_id = $1 AND o.site_id = ANY($3::uuid[])
            AND (CASE WHEN $4::text IS NOT NULL THEN o.status = $4 WHEN $5::text IS NOT NULL THEN true ELSE o.status IN ('new','allocated','picked') END)
            AND ($5::text IS NULL OR lower(o.number) = lower($5)) AND ($6::text IS NULL OR o.customer ILIKE $6)) x
        WHERE ($7 = false OR "shortLines" IS NOT NULL)
        ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, "createdAt" LIMIT $8`, [ctx.user.tenantId, ctx.now(), sites, status ?? null, number ?? null, customer ? like(customer) : null, blockedOnly, limit]);
    const byStatus: Record<string, number> = {};
    for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    return { data: { orders: rows.map((r) => ({ ...r, blocked: r.shortLines != null })), count: rows.length, byStatus, blocked: rows.filter((r) => r.shortLines != null).length }, refs: rows.slice(0, 6).map((r): Ref => ({ type: "order", label: r.number, module: "orders" })) };
  },
});

export const getPendingPickTasks = defineTool({
  name: "get_pending_pick_tasks",
  description: "Picking tasks that are not completed (queued, in progress, paused), with how many lines are already picked, who has them and how long they have waited.",
  schema: z.object({ status: z.enum(["queued", "in_progress", "paused", "completed"]).optional(), site: Site, limit: Limit(25, 50) }),
  modules: ["picking"],
  async run(ctx, { status, site, limit }) {
    const sites = pickSites(ctx, site);
    const { rows } = await ctx.db.query(
      `SELECT t.number, t.status, t.assignee_name AS assignee, t.cart, o.number AS "orderNumber", o.priority, o.customer, s.code AS site,
              floor(extract(epoch FROM ($2::timestamptz - t.created_at)) / 60)::int AS "waitingMinutes",
              COALESCE(sum(1) FILTER (WHERE r.picked), 0)::int AS "linesPicked", count(r.id)::int AS "linesTotal"
         FROM pick_tasks t JOIN orders o ON o.id = t.order_id JOIN sites s ON s.id = t.site_id
         LEFT JOIN order_lines ol ON ol.order_id = o.id LEFT JOIN reservations r ON r.order_line_id = ol.id
        WHERE t.tenant_id = $1 AND t.site_id = ANY($3::uuid[]) AND (CASE WHEN $4::text IS NOT NULL THEN t.status = $4 ELSE t.status <> 'completed' END)
        GROUP BY t.id, o.id, s.code ORDER BY CASE o.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.created_at LIMIT $5`, [ctx.user.tenantId, ctx.now(), sites, status ?? null, limit]);
    return { data: { tasks: rows, count: rows.length, unassigned: rows.filter((r) => !r.assignee).length }, refs: rows.slice(0, 6).map((r): Ref => ({ type: "task", label: r.number, module: "picking" })) };
  },
});

export const getShipmentStatus = defineTool({
  name: "get_shipment_status",
  description: "Shipping status. 'pickedWithoutLabel' = orders fully picked with no shipping label yet; 'labelledNotDispatched' = labelled shipments whose order has not been marked shipped; plus the latest shipments. A shipment can be looked up by number or order number.",
  schema: z.object({ number: z.string().trim().max(40).optional(), orderNumber: z.string().trim().max(40).optional(), site: Site, limit: Limit(15, 30) }),
  modules: ["shipping", "orders", "outbound"],
  async run(ctx, { number, orderNumber, site, limit }) {
    const sites = pickSites(ctx, site);
    const ship = `SELECT sh.number, sh.carrier, sh.service, sh.status, o.number AS "orderNumber", o.status AS "orderStatus", o.customer, sh.created_at AS "labelledAt", s.code AS site
                    FROM shipments sh JOIN orders o ON o.id = sh.order_id JOIN sites s ON s.id = sh.site_id WHERE sh.tenant_id = $1 AND sh.site_id = ANY($2::uuid[])`;
    const latest = (await ctx.db.query(`${ship} AND ($3::text IS NULL OR lower(sh.number) = lower($3)) AND ($4::text IS NULL OR lower(o.number) = lower($4)) ORDER BY sh.created_at DESC LIMIT $5`, [ctx.user.tenantId, sites, number ?? null, orderNumber ?? null, limit])).rows;
    const notDispatched = (await ctx.db.query(`${ship} AND sh.status = 'labelled' AND o.status <> 'shipped' AND o.status <> 'cancelled' ORDER BY sh.created_at LIMIT $3`, [ctx.user.tenantId, sites, limit])).rows;
    const unlabelled = (await ctx.db.query(
      `SELECT o.number, o.customer, o.priority, s.code AS site FROM orders o JOIN sites s ON s.id = o.site_id
        WHERE o.tenant_id = $1 AND o.site_id = ANY($2::uuid[]) AND o.status = 'picked' AND NOT EXISTS (SELECT 1 FROM shipments sh WHERE sh.order_id = o.id AND sh.status = 'labelled') ORDER BY o.created_at LIMIT $3`, [ctx.user.tenantId, sites, limit])).rows;
    return { data: { latest, labelledNotDispatched: notDispatched, pickedWithoutLabel: unlabelled }, refs: latest.slice(0, 5).map((r): Ref => ({ type: "shipment", label: r.number, module: "shipping" })) };
  },
});

export const getWarehouseOverview = defineTool({
  name: "get_warehouse_overview",
  description: "A snapshot of what is happening in each warehouse right now: open orders by status, blocked orders, picking backlog, inbound due and overdue, locations blocked or nearly full, and the oldest open order.",
  schema: z.object({ site: Site }),
  modules: ["dashboard", "inventory", "orders", "picking"],
  async run(ctx, { site }) {
    const ids = pickSites(ctx, site);
    const out = [];
    for (const id of ids) {
      const info = ctx.sites.find((s) => s.id === id)!;
      const q = async (sql: string, p: unknown[] = []) => (await ctx.db.query(sql, [ctx.user.tenantId, id, ...p])).rows;
      const [orders] = await q(`SELECT count(*) FILTER (WHERE status = 'new')::int AS "new", count(*) FILTER (WHERE status = 'allocated')::int AS allocated, count(*) FILTER (WHERE status = 'picked')::int AS picked,
                                       count(*) FILTER (WHERE status = 'shipped' AND shipped_at > $3::timestamptz - interval '1 day')::int AS "shippedLast24h",
                                       max(floor(extract(epoch FROM ($3::timestamptz - created_at)) / 3600)) FILTER (WHERE status IN ('new','allocated','picked'))::int AS "oldestOpenHours"
                                  FROM orders WHERE tenant_id = $1 AND site_id = $2`, [ctx.now()]);
      const [blocked] = await q(`SELECT count(DISTINCT o.id)::int AS n FROM orders o JOIN order_lines ol ON ol.order_id = o.id
                                  WHERE o.tenant_id = $1 AND o.site_id = $2 AND o.status = 'new'
                                    AND COALESCE((SELECT sum(i.total - i.reserved) FROM inventory i JOIN locations l ON l.id = i.location_id WHERE i.product_id = ol.product_id AND i.tenant_id = o.tenant_id AND i.site_id = o.site_id AND i.hold IS NULL AND l.status = 'active'), 0) < ol.quantity`);
      const [pick] = await q(`SELECT count(*) FILTER (WHERE status = 'queued')::int AS queued, count(*) FILTER (WHERE status = 'in_progress')::int AS "inProgress", count(*) FILTER (WHERE status = 'paused')::int AS paused FROM pick_tasks WHERE tenant_id = $1 AND site_id = $2`);
      const [inb] = await q(`SELECT count(*) FILTER (WHERE status IN ('expected','receiving'))::int AS open, count(*) FILTER (WHERE status IN ('expected','receiving') AND expected_at < $3::timestamptz)::int AS overdue FROM inbound_orders WHERE tenant_id = $1 AND site_id = $2`, [ctx.now()]);
      const [loc] = await q(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('blocked','maintenance'))::int AS unavailable,
                                    count(*) FILTER (WHERE capacity > 0 AND COALESCE(u.q, 0) >= 0.9 * capacity)::int AS "nearlyFull"
                               FROM locations l LEFT JOIN (SELECT location_id, sum(total) AS q FROM inventory WHERE tenant_id = $1 AND site_id = $2 GROUP BY location_id) u ON u.location_id = l.id
                              WHERE l.tenant_id = $1 AND l.site_id = $2`);
      const [stock] = await q(`SELECT COALESCE(sum(total),0)::int AS units, count(DISTINCT product_id) FILTER (WHERE total > 0)::int AS skus FROM inventory WHERE tenant_id = $1 AND site_id = $2`);
      out.push({ site: info.code, name: info.name, orders: { ...orders, blockedByShortage: blocked.n }, picking: pick, inbound: inb, locations: loc, stock });
    }
    return { data: { warehouses: out } };
  },
});
