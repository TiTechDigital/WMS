import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { runAsTenant, type Db } from "../db.js";
import { requireAuth } from "../plugins/auth.js";
import { can, type AppRole } from "@/lib/domain/permissions";

interface SiteStock { siteId: string; onHand: number; reserved: number; free: number; held: number; inTransitIn: number }

/** Per product and site: what is on hand, what could be shipped today, and what is on its way in. Only the sites the person works in. */
export interface NetProduct { id: string; sku: string; name: string; minStock: number; maxStock: number; unitCost: number; sites: SiteStock[]; total: number }
async function stockBySite(db: Db, tenantId: string, siteIds: string[], q: string | null, limit: number): Promise<NetProduct[]> {
  const products = (await db.query<{ id: string; sku: string; name: string; minStock: number; maxStock: number; unitCost: number }>(
    `SELECT p.id, p.sku, p.name, p.min_stock AS "minStock", p.max_stock AS "maxStock", p.unit_cost::float8 AS "unitCost"
       FROM products p WHERE p.tenant_id = $1 AND p.status <> 'discontinued' AND ($2::text IS NULL OR p.sku ILIKE $2 OR p.name ILIKE $2)
        AND EXISTS (SELECT 1 FROM inventory i WHERE i.product_id = p.id AND i.site_id = ANY($3::uuid[]) AND i.total > 0)
      ORDER BY p.sku LIMIT $4`, [tenantId, q ? `%${q.replace(/[%_]/g, "")}%` : null, siteIds, limit])).rows;
  if (!products.length) return [];
  const ids = products.map((p) => p.id as string);
  const inv = (await db.query(
    `SELECT product_id, site_id, sum(total)::int AS on_hand, sum(reserved)::int AS reserved,
            sum(CASE WHEN hold IS NULL THEN total - reserved ELSE 0 END)::int AS free, sum(CASE WHEN hold IS NOT NULL THEN total ELSE 0 END)::int AS held
       FROM inventory WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND product_id = ANY($3::uuid[]) GROUP BY product_id, site_id`, [tenantId, siteIds, ids])).rows;
  const transit = (await db.query(
    `SELECT l.product_id, t.to_site_id AS site_id, sum(l.shipped_qty)::int AS n FROM site_transfer_lines l JOIN site_transfers t ON t.id = l.transfer_id
      WHERE t.tenant_id = $1 AND t.status = 'in_transit' AND t.to_site_id = ANY($2::uuid[]) AND l.product_id = ANY($3::uuid[]) GROUP BY l.product_id, t.to_site_id`, [tenantId, siteIds, ids])).rows;
  const by = new Map<string, Map<string, SiteStock>>();
  const cell = (pid: string, sid: string) => {
    const m = by.get(pid) ?? new Map<string, SiteStock>(); by.set(pid, m);
    const c = m.get(sid) ?? { siteId: sid, onHand: 0, reserved: 0, free: 0, held: 0, inTransitIn: 0 }; m.set(sid, c);
    return c;
  };
  for (const r of inv) Object.assign(cell(r.product_id, r.site_id), { onHand: r.on_hand, reserved: r.reserved, free: r.free, held: r.held });
  for (const r of transit) cell(r.product_id, r.site_id).inTransitIn = r.n;
  return products.map((p) => {
    const sites = siteIds.map((sid) => by.get(p.id)?.get(sid) ?? { siteId: sid, onHand: 0, reserved: 0, free: 0, held: 0, inTransitIn: 0 });
    return { ...p, sites, total: sites.reduce((n, s) => n + s.onHand, 0) };
  });
}

/** Rebalancing ideas: a site below the product's minimum (counting what is already on its way) is offered stock from sites that keep their own minimum and still have more. */
export function suggest(rows: NetProduct[]) {
  const out: { productId: string; sku: string; name: string; fromSiteId: string; toSiteId: string; quantity: number; shortBy: number }[] = [];
  for (const p of rows) {
    if (p.minStock <= 0) continue;
    const donors = p.sites.map((s) => ({ siteId: s.siteId, spare: s.free - p.minStock })).filter((d) => d.spare > 0).sort((a, b) => b.spare - a.spare);
    const needy = p.sites.map((s) => ({ siteId: s.siteId, short: p.minStock - (s.onHand + s.inTransitIn) })).filter((d) => d.short > 0 && p.sites.find((x) => x.siteId === d.siteId)!.onHand >= 0).sort((a, b) => b.short - a.short);
    for (const n of needy) {
      let short = n.short;
      for (const d of donors) {
        if (short <= 0) break;
        if (d.siteId === n.siteId || d.spare <= 0) continue;
        const q = Math.min(short, d.spare);
        out.push({ productId: p.id, sku: p.sku, name: p.name, fromSiteId: d.siteId, toSiteId: n.siteId, quantity: q, shortBy: n.short });
        d.spare -= q; short -= q;
      }
    }
  }
  return out;
}

export function networkRoutes(app: FastifyInstance, db: Db) {
  /** One card per site the person works in. */
  app.get("/network/sites", async (req) => {
    const u = requireAuth(req);
    const money = can(u.role, "money.view");
    const { rows } = await db.query(
      `SELECT s.id, s.code, s.name,
              (SELECT count(DISTINCT i.product_id)::int FROM inventory i WHERE i.site_id = s.id AND i.total > 0) AS skus,
              (SELECT COALESCE(sum(i.total), 0)::int FROM inventory i WHERE i.site_id = s.id) AS units,
              (SELECT COALESCE(sum(i.reserved), 0)::int FROM inventory i WHERE i.site_id = s.id) AS reserved,
              (SELECT COALESCE(sum(i.total), 0)::int FROM inventory i WHERE i.site_id = s.id AND i.hold IS NOT NULL) AS held,
              (SELECT COALESCE(sum(l.capacity), 0)::int FROM locations l WHERE l.site_id = s.id AND l.status = 'active') AS capacity,
              (SELECT count(*)::int FROM locations l WHERE l.site_id = s.id) AS locations,
              (SELECT count(*)::int FROM orders o WHERE o.site_id = s.id AND o.status IN ('new','allocated')) AS "openOrders",
              (SELECT count(*)::int FROM inbound_orders o WHERE o.site_id = s.id AND o.status IN ('expected','receiving')) AS "openInbound",
              (SELECT count(*)::int FROM (SELECT i.product_id FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.site_id = s.id AND p.min_stock > 0 GROUP BY i.product_id, p.min_stock HAVING sum(i.total) < p.min_stock) b) AS "belowMin",
              (SELECT COALESCE(sum(x.shipped_qty), 0)::int FROM site_transfer_lines x JOIN site_transfers t ON t.id = x.transfer_id WHERE t.to_site_id = s.id AND t.status = 'in_transit') AS "incoming",
              (SELECT COALESCE(sum(x.shipped_qty), 0)::int FROM site_transfer_lines x JOIN site_transfers t ON t.id = x.transfer_id WHERE t.from_site_id = s.id AND t.status = 'in_transit') AS "outgoing",
              (SELECT count(*)::int FROM site_transfers t WHERE t.status = 'requested' AND t.from_site_id = s.id) AS "toShip",
              (SELECT COALESCE(sum(i.total * p.unit_cost), 0)::float8 FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.site_id = s.id) AS value
         FROM sites s WHERE s.tenant_id = $1 AND s.id = ANY($2::uuid[]) ORDER BY s.code`, [u.tenantId, u.siteIds]);
    if (!money) for (const r of rows) r.value = null;
    return { sites: rows };
  });

  app.get("/network/stock", async (req) => {
    const u = requireAuth(req);
    const q = z.object({ q: z.string().trim().max(60).optional(), limit: z.coerce.number().int().min(1).max(300).default(100) }).parse(req.query);
    const sites = (await db.query("SELECT id, code, name FROM sites WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY code", [u.tenantId, u.siteIds])).rows;
    const products = await stockBySite(db, u.tenantId, sites.map((s) => s.id as string), q.q ?? null, q.limit);
    return { sites, products };
  });

  app.get("/network/suggestions", async (req) => {
    const u = requireAuth(req);
    const sites = (await db.query("SELECT id, code, name FROM sites WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY code", [u.tenantId, u.siteIds])).rows;
    if (sites.length < 2) return { suggestions: [] };
    const rows = await stockBySite(db, u.tenantId, sites.map((s) => s.id as string), null, 300);
    return { suggestions: suggest(rows).slice(0, 200) };
  });

  /**
   * The same person's other companies, side by side. Each one is read as that company, with that account's own sites and role,
   * so this shows exactly what signing in there would show, and nothing more.
   */
  app.get("/network/companies", async (req) => {
    const u = requireAuth(req);
    const accounts = (await db.query("SELECT * FROM linked_accounts($1)", [u.id])).rows.filter((a) => a.active && !a.portal_customer);
    const mine = accounts.find((a) => a.user_id === u.id);
    const list = mine ? accounts : [{ user_id: u.id, tenant_id: u.tenantId, slug: "", company: "", email: u.email, name: u.name, role: u.role, active: true }];
    const companies = await Promise.all(list.map(async (a) => {
      const body = await runAsTenant(a.tenant_id as string, async () => {
        const sites = (await db.query("SELECT site_id FROM user_sites WHERE user_id = $1", [a.user_id])).rows.map((r) => r.site_id as string);
        if (!sites.length) return { sites: 0, skus: 0, units: 0, openOrders: 0, openInbound: 0, belowMin: 0, inTransit: 0, value: null as number | null };
        const t = a.tenant_id as string;
        const r = (await db.query(
          `SELECT (SELECT count(DISTINCT product_id)::int FROM inventory WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND total > 0) AS skus,
                  (SELECT COALESCE(sum(total), 0)::int FROM inventory WHERE tenant_id = $1 AND site_id = ANY($2::uuid[])) AS units,
                  (SELECT count(*)::int FROM orders WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND status IN ('new','allocated')) AS "openOrders",
                  (SELECT count(*)::int FROM inbound_orders WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND status IN ('expected','receiving')) AS "openInbound",
                  (SELECT count(*)::int FROM (SELECT i.product_id FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.tenant_id = $1 AND i.site_id = ANY($2::uuid[]) AND p.min_stock > 0 GROUP BY i.product_id, p.min_stock HAVING sum(i.total) < p.min_stock) b) AS "belowMin",
                  (SELECT COALESCE(sum(l.shipped_qty), 0)::int FROM site_transfer_lines l JOIN site_transfers x ON x.id = l.transfer_id WHERE x.tenant_id = $1 AND x.status = 'in_transit' AND (x.to_site_id = ANY($2::uuid[]) OR x.from_site_id = ANY($2::uuid[]))) AS "inTransit",
                  (SELECT COALESCE(sum(i.total * p.unit_cost), 0)::float8 FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.tenant_id = $1 AND i.site_id = ANY($2::uuid[])) AS value`, [t, sites])).rows[0];
        return { sites: sites.length, ...r, value: can(a.role as AppRole, "money.view") ? r.value : null };
      });
      return { userId: a.user_id, tenantId: a.tenant_id, slug: a.slug, company: a.company, role: a.role, current: a.user_id === u.id, ...body };
    }));
    return { companies };
  });
}
