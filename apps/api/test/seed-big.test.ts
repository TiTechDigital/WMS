import { describe, expect, it } from "vitest";
import { seedDemo } from "../src/seed.js";
import { seedBig } from "../src/seed-big.js";
import { login, useApp } from "./helpers.js";

const ctx = useApp();
const NOW = new Date("2025-06-01T12:00:00Z");

async function demoCompany() {
  await ctx.db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log RESTART IDENTITY CASCADE; COMMIT");
  await seedDemo(ctx.db, { password: "a long demo password" });
}

describe("big seed", () => {
  it("creates a coherent year of data", async () => {
    await demoCompany();
    const r = await seedBig(ctx.db, { products: 150, orders: 900, now: NOW });
    expect(r.products).toBe(150);
    expect(r.orders).toBe(900);
    const q = async (sql: string) => (await ctx.db.query(sql)).rows;

    // On-hand equals the sum of the ledger and the last balance, for every stock row, and is never negative.
    expect(await q(`SELECT i.id FROM inventory i LEFT JOIN (SELECT inventory_id, sum(delta) AS s FROM ledger GROUP BY 1) l ON l.inventory_id = i.id WHERE i.total <> coalesce(l.s, 0)`)).toEqual([]);
    expect(await q(`SELECT i.id FROM inventory i JOIN LATERAL (SELECT balance FROM ledger WHERE inventory_id = i.id ORDER BY id DESC LIMIT 1) l ON true WHERE l.balance <> i.total`)).toEqual([]);
    expect(await q(`SELECT 1 FROM ledger WHERE balance < 0`)).toEqual([]);
    // Each ledger entry's balance is the running sum, in id order.
    expect(await q(`SELECT 1 FROM (SELECT balance, sum(delta) OVER (PARTITION BY inventory_id ORDER BY id) AS run FROM ledger) x WHERE balance <> run`)).toEqual([]);
    // Time never goes backwards inside one stock row.
    expect(await q(`SELECT 1 FROM (SELECT created_at, lag(created_at) OVER (PARTITION BY inventory_id ORDER BY id) AS prev FROM ledger) x WHERE created_at < prev`)).toEqual([]);

    // Reserved units are exactly the open reservations.
    expect(await q(`SELECT i.id FROM inventory i LEFT JOIN (SELECT inventory_id, sum(quantity) AS s FROM reservations GROUP BY 1) r ON r.inventory_id = i.id WHERE i.reserved <> coalesce(r.s, 0)`)).toEqual([]);
    // Every line of an open order is fully reserved; shipped, cancelled and new orders reserve nothing.
    expect(await q(`SELECT l.id FROM order_lines l JOIN orders o ON o.id = l.order_id LEFT JOIN (SELECT order_line_id, sum(quantity) AS s FROM reservations GROUP BY 1) r ON r.order_line_id = l.id
                    WHERE (o.status IN ('allocated','picked') AND coalesce(r.s,0) <> l.quantity) OR (o.status IN ('new','shipped','cancelled') AND r.s IS NOT NULL)`)).toEqual([]);
    // Shipped orders left through the ledger, once each line is covered.
    expect(await q(`SELECT o.id FROM orders o WHERE o.status = 'shipped' AND (SELECT coalesce(sum(quantity),0) FROM order_lines WHERE order_id = o.id) <> (SELECT coalesce(-sum(delta),0) FROM ledger WHERE ref = o.number AND reason = 'Shipment')`)).toEqual([]);
    // Held stock is never reserved.
    expect(await q(`SELECT 1 FROM inventory WHERE hold IS NOT NULL AND reserved > 0`)).toEqual([]);
    // Pick tasks exist for allocated, picked and shipped orders.
    expect(await q(`SELECT o.id FROM orders o LEFT JOIN pick_tasks t ON t.order_id = o.id WHERE o.status IN ('allocated','picked','shipped') AND t.id IS NULL`)).toEqual([]);

    // Every location sits in a rack of the floor plan, inside its bays and levels, and no two racks overlap.
    expect(await q(`SELECT code FROM locations WHERE layout_item_id IS NULL`)).toEqual([]);
    expect(await q(`SELECT 1 FROM locations l JOIN layout_items i ON i.id = l.layout_item_id WHERE l.bay > (i.props->>'bays')::int OR l.level > (i.props->>'levels')::int`)).toEqual([]);
    expect(await q(`SELECT 1 FROM layout_items a JOIN layout_items b ON a.site_id = b.site_id AND a.id < b.id WHERE a.kind = 'rack' AND b.kind = 'rack' AND a.x < b.x + b.w AND b.x < a.x + a.w AND a.y < b.y + b.h AND b.y < a.y + a.h`)).toEqual([]);
    expect(await q(`SELECT 1 FROM layout_items i JOIN site_layouts s ON s.site_id = i.site_id WHERE i.x + i.w > s.width_m + 0.01 OR i.y + i.h > s.height_m + 0.01`)).toEqual([]);
    expect(Number((await q(`SELECT count(*) AS n FROM layout_items WHERE kind = 'rack' AND props->>'prefix' LIKE 'PA%'`))[0].n)).toBe(27);
    // Every status is present, there is a long history, and capacity holds what was put in.
    const statuses = (await q(`SELECT DISTINCT status FROM orders`)).map((x) => x.status).sort();
    expect(statuses).toEqual(["allocated", "cancelled", "new", "picked", "shipped"]);
    expect((await q(`SELECT (max(created_at) - min(created_at)) > interval '300 days' AS long FROM ledger`))[0].long).toBe(true);
    expect(await q(`SELECT l.id FROM locations l JOIN (SELECT location_id, sum(total) AS s FROM inventory GROUP BY 1) i ON i.location_id = l.id WHERE i.s > l.capacity`)).toEqual([]);
    expect(Number((await q(`SELECT count(*) AS n FROM master_records`))[0].n)).toBeGreaterThan(50);
    expect(Number((await q(`SELECT count(*) AS n FROM inbound_orders WHERE status IN ('expected','receiving')`))[0].n)).toBe(40);
  });

  it("is deterministic and runs only once", async () => {
    await demoCompany();
    const a = await seedBig(ctx.db, { products: 40, orders: 80, now: NOW });
    const sample = (await ctx.db.query("SELECT number, status, customer FROM orders ORDER BY number LIMIT 20")).rows;
    expect(await seedBig(ctx.db, { products: 40, orders: 80, now: NOW })).toMatchObject({ skipped: true });
    await demoCompany();
    const b = await seedBig(ctx.db, { products: 40, orders: 80, now: NOW });
    expect(b).toEqual(a);
    expect((await ctx.db.query("SELECT number, status, customer FROM orders ORDER BY number LIMIT 20")).rows).toEqual(sample);
  });

  it("works through the application: the data can be read and orders can be shipped", async () => {
    await demoCompany();
    await seedBig(ctx.db, { products: 80, orders: 200, now: NOW });
    const { cookie } = await login(ctx.app, "manager@demo.test", "demo", "a long demo password");
    const sites = (await ctx.app.inject({ method: "GET", url: "/sites", headers: { cookie } })).json().sites;
    const sid = sites[0].id;
    const orders = (await ctx.app.inject({ method: "GET", url: `/sites/${sid}/orders`, headers: { cookie } })).json().orders;
    expect(orders.length).toBeGreaterThan(20);
    const picked = orders.find((o: { status: string }) => o.status === "picked");
    if (picked) {
      const res = await ctx.app.inject({ method: "POST", url: `/sites/${sid}/orders/${picked.id}/ship`, headers: { cookie } });
      expect(res.statusCode).toBe(200);
    }
    const sync = await ctx.app.inject({ method: "GET", url: "/sync", headers: { cookie } });
    expect(sync.statusCode).toBe(200);
  });

  it("refuses a company that does not exist", async () => {
    await ctx.db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log RESTART IDENTITY CASCADE; COMMIT");
    await expect(seedBig(ctx.db, { slug: "nope", now: NOW })).rejects.toThrow(/no company/);
  });
});

describe("big seed with the admin account of the hosted setup", () => {
  it("the Admin created by ensureAdmin sees the big data set", async () => {
    await demoCompany();
    const { ensureAdmin } = await import("../src/seed.js");
    expect(await ensureAdmin(ctx.db, { email: "Boss@Example.com", password: "a long demo password" })).toBe(true);
    await seedBig(ctx.db, { products: 60, orders: 100, now: NOW });
    const { res, cookie } = await login(ctx.app, "boss@example.com", "demo", "a long demo password");
    expect(res.statusCode).toBe(200);
    const sync = await ctx.app.inject({ method: "GET", url: "/sync", headers: { cookie } });
    expect(sync.statusCode).toBe(200);
    const r = sync.json().responses as Record<string, any>;
    expect(r["/products"].products.length).toBeGreaterThan(60);
    const sites = r["/sites"].sites as { id: string }[];
    expect(sites.length).toBeGreaterThan(0);
    for (const s of sites) { expect(r[`/sites/${s.id}/inventory`]).not.toBeNull(); expect(r[`/sites/${s.id}/orders`]).not.toBeNull(); }
  });
});
