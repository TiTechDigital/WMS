import { z } from "zod";
import { defineTool, like, pickSites, ToolError, type Ref } from "./registry.js";

const Site = z.string().trim().max(40).optional().describe("Warehouse code or name. Leave out to look at all the person's warehouses.");
const Limit = (def: number, max: number) => z.number().int().min(1).max(max).default(def);
const productRef = (sku: string, name: string): Ref => ({ type: "product", label: `${sku} · ${name}`, module: "products" });

export const searchProducts = defineTool({
  name: "search_products",
  description: "Find products in the catalogue by SKU, name or barcode (partial text works). Returns each product's thresholds and current stock.",
  schema: z.object({ query: z.string().trim().min(1).max(80), limit: Limit(10, 25) }),
  modules: ["products", "inventory"],
  async run(ctx, { query, limit }) {
    const sites = pickSites(ctx);
    const { rows } = await ctx.db.query(
      `SELECT p.sku, p.name, p.barcode, p.status, p.min_stock AS "minStock", p.max_stock AS "maxStock",
              COALESCE((SELECT sum(i.total) FROM inventory i WHERE i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.site_id = ANY($3::uuid[])), 0)::int AS "onHand",
              COALESCE((SELECT sum(i.total - i.reserved) FROM inventory i WHERE i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.site_id = ANY($3::uuid[]) AND i.hold IS NULL), 0)::int AS available
         FROM products p WHERE p.tenant_id = $1 AND (p.sku ILIKE $2 OR p.name ILIKE $2 OR p.barcode = $4)
        ORDER BY (lower(p.sku) = lower($4)) DESC, p.sku LIMIT $5`, [ctx.user.tenantId, like(query), sites, query, limit]);
    return { data: { products: rows, count: rows.length }, refs: rows.map((r) => productRef(r.sku, r.name)) };
  },
});

async function productBySku(ctx: Parameters<typeof searchProducts.run>[0], sku: string) {
  const p = (await ctx.db.query("SELECT id, sku, name, min_stock AS \"minStock\", max_stock AS \"maxStock\" FROM products WHERE tenant_id = $1 AND lower(sku) = lower($2)", [ctx.user.tenantId, sku])).rows[0];
  if (!p) throw new ToolError(`No product with SKU "${sku}" exists. Use search_products to look for similar ones.`);
  return p as { id: string; sku: string; name: string; minStock: number; maxStock: number };
}

export const getInventory = defineTool({
  name: "get_inventory",
  description: "Stock levels. With a SKU: totals and every location, lot and expiry holding it. Without a SKU: a summary per product, optionally filtered by text or by a location code. 'available' is on hand minus reserved, excluding stock on hold.",
  schema: z.object({ sku: z.string().trim().max(40).optional(), query: z.string().trim().max(80).optional(), locationCode: z.string().trim().max(40).optional(), site: Site, limit: Limit(25, 50) }),
  modules: ["inventory"],
  async run(ctx, { sku, query, locationCode, site, limit }) {
    const sites = pickSites(ctx, site);
    if (sku) {
      const p = await productBySku(ctx, sku);
      const { rows } = await ctx.db.query(
        `SELECT s.code AS site, l.code AS location, l.type AS "locationType", l.status AS "locationStatus", i.lot, i.expires_at AS "expiresAt", i.total AS "onHand", i.reserved, i.total - i.reserved AS available, i.hold
           FROM inventory i JOIN locations l ON l.id = i.location_id JOIN sites s ON s.id = i.site_id
          WHERE i.tenant_id = $1 AND i.product_id = $2 AND i.site_id = ANY($3::uuid[]) AND i.total > 0 ORDER BY i.total DESC, l.code LIMIT $4`, [ctx.user.tenantId, p.id, sites, limit]);
      const all = (await ctx.db.query(
        `SELECT COALESCE(sum(total),0)::int AS "onHand", COALESCE(sum(reserved),0)::int AS reserved, COALESCE(sum(total - reserved) FILTER (WHERE hold IS NULL),0)::int AS available, COALESCE(sum(total) FILTER (WHERE hold IS NOT NULL),0)::int AS "onHold", count(*) FILTER (WHERE total > 0)::int AS rows
           FROM inventory WHERE tenant_id = $1 AND product_id = $2 AND site_id = ANY($3::uuid[])`, [ctx.user.tenantId, p.id, sites])).rows[0];
      return { data: { product: { sku: p.sku, name: p.name, minStock: p.minStock, maxStock: p.maxStock }, totals: all, locations: rows, listed: rows.length, moreRows: Math.max(0, all.rows - rows.length) }, refs: [productRef(p.sku, p.name)] };
    }
    const { rows } = await ctx.db.query(
      `SELECT p.sku, p.name, sum(i.total)::int AS "onHand", sum(i.reserved)::int AS reserved, COALESCE(sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL),0)::int AS available,
              COALESCE(sum(i.total) FILTER (WHERE i.hold IS NOT NULL),0)::int AS "onHold", count(DISTINCT i.location_id)::int AS locations
         FROM inventory i JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id
        WHERE i.tenant_id = $1 AND i.site_id = ANY($2::uuid[]) AND i.total > 0
          AND ($3::text IS NULL OR p.sku ILIKE $3 OR p.name ILIKE $3) AND ($4::text IS NULL OR lower(l.code) = lower($4))
        GROUP BY p.sku, p.name ORDER BY sum(i.total) DESC, p.sku LIMIT $5`, [ctx.user.tenantId, sites, query ? like(query) : null, locationCode ?? null, limit]);
    return { data: { products: rows, count: rows.length, note: rows.length === limit ? "Possibly more products exist; narrow the search." : undefined }, refs: rows.slice(0, 8).map((r) => productRef(r.sku, r.name)) };
  },
});

export const findProductLocations = defineTool({
  name: "find_product_locations",
  description: "Where a product is stored: each location with quantity available, lot, expiry, and the pallets (LPNs) holding it.",
  schema: z.object({ sku: z.string().trim().min(1).max(40), site: Site }),
  modules: ["inventory", "locations"],
  async run(ctx, { sku, site }) {
    const sites = pickSites(ctx, site);
    const p = await productBySku(ctx, sku);
    const locs = (await ctx.db.query(
      `SELECT s.code AS site, l.code AS location, l.type, l.status, i.lot, i.expires_at AS "expiresAt", i.total AS "onHand", i.total - i.reserved AS available, i.hold
         FROM inventory i JOIN locations l ON l.id = i.location_id JOIN sites s ON s.id = i.site_id
        WHERE i.tenant_id = $1 AND i.product_id = $2 AND i.site_id = ANY($3::uuid[]) AND i.total > 0 ORDER BY (i.hold IS NULL) DESC, i.total - i.reserved DESC, l.code LIMIT 40`, [ctx.user.tenantId, p.id, sites])).rows;
    const pallets = (await ctx.db.query(
      `SELECT n.number, n.type, n.quantity, n.lot, l.code AS location FROM lpns n JOIN locations l ON l.id = n.location_id
        WHERE n.tenant_id = $1 AND n.product_id = $2 AND n.site_id = ANY($3::uuid[]) ORDER BY n.number LIMIT 15`, [ctx.user.tenantId, p.id, sites])).rows;
    return { data: { product: { sku: p.sku, name: p.name }, locations: locs, pallets, found: locs.length > 0 }, refs: [productRef(p.sku, p.name), ...locs.slice(0, 5).map((l): Ref => ({ type: "location", label: l.location, module: "locations" }))] };
  },
});

export const getPalletDetails = defineTool({
  name: "get_pallet_details",
  description: "Pallets, cases and totes (LPNs). Look one up by number, or list those holding a SKU, or sitting in a location.",
  schema: z.object({ number: z.string().trim().max(40).optional(), sku: z.string().trim().max(40).optional(), locationCode: z.string().trim().max(40).optional(), site: Site, limit: Limit(20, 40) })
    .refine((v) => v.number || v.sku || v.locationCode, { message: "Give a pallet number, a SKU or a location code." }),
  modules: ["lpns", "inventory"],
  async run(ctx, { number, sku, locationCode, site, limit }) {
    const sites = pickSites(ctx, site);
    const { rows } = await ctx.db.query(
      `SELECT n.number, n.type, n.quantity, n.lot, n.expires_at AS "expiresAt", p.sku, p.name, l.code AS location, s.code AS site, n.created_at AS "createdAt"
         FROM lpns n JOIN products p ON p.id = n.product_id JOIN locations l ON l.id = n.location_id JOIN sites s ON s.id = n.site_id
        WHERE n.tenant_id = $1 AND n.site_id = ANY($2::uuid[]) AND ($3::text IS NULL OR lower(n.number) = lower($3)) AND ($4::text IS NULL OR lower(p.sku) = lower($4)) AND ($5::text IS NULL OR lower(l.code) = lower($5))
        ORDER BY n.number LIMIT $6`, [ctx.user.tenantId, sites, number ?? null, sku ?? null, locationCode ?? null, limit]);
    return { data: { pallets: rows, count: rows.length }, refs: rows.slice(0, 6).map((r): Ref => ({ type: "pallet", label: `${r.number} · ${r.sku}`, module: "lpns" })) };
  },
});

export const getInventoryAlerts = defineTool({
  name: "get_inventory_alerts",
  description: "Products below their minimum stock (reorder threshold), stock-outs, products above their maximum, and stock on hold (quarantine, QC hold, damaged, expired).",
  schema: z.object({ site: Site, limit: Limit(20, 40) }),
  modules: ["inventory", "dashboard", "insights"],
  async run(ctx, { site, limit }) {
    const sites = pickSites(ctx, site);
    const base = `SELECT p.sku, p.name, p.min_stock AS "minStock", p.max_stock AS "maxStock",
        COALESCE(sum(i.total),0)::int AS "onHand", COALESCE(sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL),0)::int AS available
      FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.site_id = ANY($2::uuid[])
      WHERE p.tenant_id = $1 AND p.status = 'active' GROUP BY p.id`;
    const below = (await ctx.db.query(`SELECT *, "minStock" - available AS shortfall FROM (${base}) x WHERE "minStock" > 0 AND available < "minStock" ORDER BY (available = 0) DESC, "minStock" - available DESC, sku LIMIT $3`, [ctx.user.tenantId, sites, limit])).rows;
    const over = (await ctx.db.query(`SELECT *, "onHand" - "maxStock" AS excess FROM (${base}) x WHERE "maxStock" > 0 AND "onHand" > "maxStock" ORDER BY "onHand" - "maxStock" DESC, sku LIMIT $3`, [ctx.user.tenantId, sites, limit])).rows;
    const held = (await ctx.db.query(
      `SELECT p.sku, p.name, i.hold, sum(i.total)::int AS units, count(*)::int AS locations FROM inventory i JOIN products p ON p.id = i.product_id
        WHERE i.tenant_id = $1 AND i.site_id = ANY($2::uuid[]) AND i.hold IS NOT NULL AND i.total > 0 GROUP BY p.sku, p.name, i.hold ORDER BY sum(i.total) DESC LIMIT $3`, [ctx.user.tenantId, sites, limit])).rows;
    return { data: { belowMinimum: below, aboveMaximum: over, onHold: held, note: "Thresholds are set per product in the catalogue; products without a minimum are not checked." }, refs: below.slice(0, 6).map((r) => productRef(r.sku, r.name)) };
  },
});

export const getExpiringLots = defineTool({
  name: "get_expiring_lots",
  description: "Lots that have expired or expire within a number of days, with location and quantity.",
  schema: z.object({ days: z.number().int().min(1).max(365).default(30), includeExpired: z.boolean().default(true), site: Site, limit: Limit(30, 50) }),
  modules: ["inventory", "traceability"],
  async run(ctx, { days, includeExpired, site, limit }) {
    const sites = pickSites(ctx, site);
    const { rows } = await ctx.db.query(
      `SELECT p.sku, p.name, i.lot, l.code AS location, s.code AS site, i.total AS quantity, i.hold, i.expires_at AS "expiresAt",
              floor(extract(epoch FROM (i.expires_at - $2::timestamptz)) / 86400)::int AS "daysLeft"
         FROM inventory i JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id JOIN sites s ON s.id = i.site_id
        WHERE i.tenant_id = $1 AND i.site_id = ANY($3::uuid[]) AND i.total > 0 AND i.expires_at IS NOT NULL
          AND i.expires_at <= $2::timestamptz + make_interval(days => $4) AND ($5 OR i.expires_at >= $2::timestamptz)
        ORDER BY i.expires_at, p.sku LIMIT $6`, [ctx.user.tenantId, ctx.now(), sites, days, includeExpired, limit]);
    const expired = rows.filter((r) => r.daysLeft < 0).length;
    return { data: { lots: rows, count: rows.length, alreadyExpired: expired, windowDays: days }, refs: rows.slice(0, 6).map((r) => productRef(r.sku, r.name)) };
  },
});
