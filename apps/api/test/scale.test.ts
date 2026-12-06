import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";

const ctx = useApp();
const cookie = async () => (await login(ctx.app, ctx.world.users.Manager.email)).cookie;
const get = async (url: string) => (await ctx.app.inject({ method: "GET", url, headers: { cookie: await cookie() } })).json();

/** 3,000 products, a stock row each, and 1,200 orders of two lines, written straight to the tables. */
async function bulkWorld() {
  const { tenantId: t, siteId: s, locationId: loc } = ctx.world;
  await ctx.db.query(`INSERT INTO products(tenant_id, sku, name, unit_price) SELECT $1, 'SKU-' || lpad(g::text, 5, '0'), 'Product ' || g, 5 FROM generate_series(1, 3000) g`, [t]);
  await ctx.db.query(`INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total) SELECT $1, $2, p.id, $3, 'L1', 10 FROM products p WHERE p.tenant_id = $1 AND p.sku LIKE 'SKU-%'`, [t, s, loc]);
  await ctx.db.query(`INSERT INTO orders(tenant_id, site_id, number, customer, status, created_at) SELECT $1, $2, 'SO-' || lpad(g::text, 5, '0'), CASE WHEN g % 2 = 0 THEN 'Acme' ELSE 'Beta' END, CASE WHEN g % 3 = 0 THEN 'shipped' ELSE 'new' END, now() - (g || ' minutes')::interval FROM generate_series(1, 1200) g`, [t, s]);
  await ctx.db.query(`INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) SELECT $1, o.id, p.id, 1 FROM orders o CROSS JOIN LATERAL (SELECT id FROM products WHERE tenant_id = $1 AND sku LIKE 'SKU-%' ORDER BY sku LIMIT 2) p WHERE o.tenant_id = $1 AND o.number LIKE 'SO-%'`, [t]);
}

describe("paging and filters on big lists", () => {
  it("walks every stock row exactly once, in pages, and finds a SKU by its start", async () => {
    await bulkWorld();
    const seen = new Set<string>();
    let cursor: string | null = null, pages = 0;
    do {
      const r: { inventory: { id: string }[]; nextCursor: string | null } = await get(`/sites/${ctx.world.siteId}/inventory?limit=700${cursor ? `&cursor=${cursor}` : ""}`);
      expect(r.inventory.length).toBeLessThanOrEqual(700);
      r.inventory.forEach((x) => { expect(seen.has(x.id)).toBe(false); seen.add(x.id); });
      cursor = r.nextCursor; pages++;
    } while (cursor);
    expect(seen.size).toBe(3000);
    expect(pages).toBe(5);
    const hit = await get(`/sites/${ctx.world.siteId}/inventory?limit=50&q=sku-0012`);
    expect(hit.inventory.length).toBe(10); // SKU-00120 … SKU-00129
    expect(hit.inventory.every((x: { sku: string }) => x.sku.startsWith("SKU-0012"))).toBe(true);
    expect((await get(`/sites/${ctx.world.siteId}/inventory?limit=5&q=%25`)).inventory).toEqual([]); // a percent sign is text, not a wildcard
  });

  it("keeps older open orders visible in sync without including older closed orders", async () => {
    await bulkWorld();
    const path = `/sites/${ctx.world.siteId}/orders`;
    const { responses } = await get("/sync");
    const orders = responses[path].orders as { number: string; status: string }[];
    expect(orders.filter((order) => order.status === "new")).toHaveLength(800);
    expect(orders.some((order) => order.number === "SO-01200")).toBe(false);
  });

  it("without a limit the full list still comes back, as before", async () => {
    await bulkWorld();
    expect((await get(`/sites/${ctx.world.siteId}/inventory`)).inventory).toHaveLength(3000);
  });

  it("pages orders newest first without skipping or repeating any, and filters by status and text", async () => {
    await bulkWorld();
    const seen: string[] = [];
    let before: string | null = null;
    do {
      const r: { orders: { number: string; lines: unknown[] }[]; nextBefore: string | null } = await get(`/sites/${ctx.world.siteId}/orders?limit=250${before ? `&before=${encodeURIComponent(before)}` : ""}`);
      r.orders.forEach((o) => { expect(o.lines).toHaveLength(2); seen.push(o.number); });
      before = r.nextBefore;
    } while (before);
    expect(seen).toHaveLength(1200);
    expect(new Set(seen).size).toBe(1200);
    expect(seen[0]).toBe("SO-00001"); // created one minute ago
    expect(seen[1199]).toBe("SO-01200");
    const shipped = await get(`/sites/${ctx.world.siteId}/orders?limit=500&status=shipped`);
    expect(shipped.orders).toHaveLength(400);
    const acme = await get(`/sites/${ctx.world.siteId}/orders?limit=500&q=acme&status=new`);
    expect(acme.orders.every((o: { customer: string; status: string }) => o.customer === "Acme" && o.status === "new")).toBe(true);
    expect((await get(`/sites/${ctx.world.siteId}/orders?q=SO-0019`)).orders.length).toBe(10);
  });

  it("the default order list is no longer cut at 200 when asked for more", async () => {
    await bulkWorld();
    expect((await get(`/sites/${ctx.world.siteId}/orders`)).orders).toHaveLength(200);
    expect((await get(`/sites/${ctx.world.siteId}/orders?limit=500`)).orders).toHaveLength(500);
  });

  it("pages the ledger with a cursor and narrows it by product", async () => {
    const { tenantId: t, siteId: s, productId: p, locationId: l } = ctx.world;
    const inv = (await ctx.db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total) VALUES ($1,$2,$3,$4,'L',0) RETURNING id", [t, s, p, l])).rows[0].id;
    await ctx.db.query("ALTER TABLE ledger DISABLE TRIGGER ledger_append_only");
    await ctx.db.query(`INSERT INTO ledger(tenant_id, site_id, inventory_id, product_id, location_id, lot, delta, balance, reason) SELECT $1,$2,$3,$4,$5,'L',1,g,'Receipt' FROM generate_series(1,450) g`, [t, s, inv, p, l]);
    await ctx.db.query("ALTER TABLE ledger ENABLE TRIGGER ledger_append_only");
    const ids: number[] = [];
    let before: number | null = null;
    do {
      const r: { entries: { id: number }[]; nextBefore: number | null } = await get(`/sites/${s}/ledger?limit=100${before ? `&before=${before}` : ""}&productId=${p}`);
      r.entries.forEach((e) => ids.push(e.id));
      before = r.nextBefore;
    } while (before);
    expect(ids).toHaveLength(450);
    expect([...ids].sort((a, b) => b - a)).toEqual(ids);
    expect((await get(`/sites/${s}/ledger?reason=Nothing`)).entries).toEqual([]);
  });
});
