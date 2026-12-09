import { describe, expect, it } from "vitest";
import { login, seedWorld, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (role: "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin") => (await login(ctx.app, ctx.world.users[role].email)).cookie;
const call = (method: "GET" | "POST", url: string, cookie: string, payload?: unknown) => ctx.app.inject({ method, url, headers: { cookie }, payload: payload as never });

/** A second site (BOS) with one location. Operators and Supervisors work in both; the Manager only in ATL. */
async function twoSites() {
  const w = ctx.world;
  const bos = (await ctx.db.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,'BOS','Boston') RETURNING id", [w.tenantId])).rows[0].id as string;
  const dock = (await ctx.db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,'BOS-A','pallet') RETURNING id", [w.tenantId, bos])).rows[0].id as string;
  for (const r of ["Operator", "Supervisor"] as const) await ctx.db.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [w.users[r].id, bos]);
  return { bos, dock };
}
const stock = (siteId: string, locationId: string, qty: number, lot = "", expiresAt?: string) => withTx(ctx.db, (tx) =>
  postMovement(tx, { tenantId: ctx.world.tenantId, siteId, productId: ctx.world.productId, locationId, lot, expiresAt: expiresAt ? new Date(expiresAt) : null, delta: qty, reason: "Receipt" }));
const onHand = async (siteId: string) => Number((await ctx.db.query("SELECT COALESCE(sum(total),0) AS n FROM inventory WHERE site_id = $1", [siteId])).rows[0].n);
const key = () => `k-${Math.random().toString(36).slice(2)}-${Date.now()}`;

describe("transfers between sites", () => {
  it("ships first-expiry lots, keeps lots and dates for the destination, and records what did not arrive", async () => {
    const { bos, dock } = await twoSites();
    const w = ctx.world;
    await stock(w.siteId, w.locationId, 6, "L-LATE", "2030-06-01");
    await stock(w.siteId, w.location2Id, 4, "L-SOON", "2029-01-01");
    const sup = await as("Supervisor");
    const made = await call("POST", "/site-transfers", sup, { fromSiteId: w.siteId, toSiteId: bos, reason: "Rebalance", lines: [{ productId: w.productId, quantity: 7 }, { productId: w.productId, quantity: 1 }] });
    expect(made.statusCode).toBe(201);
    const { id, number } = made.json();
    expect(number).toBe("IST-000001");
    const k = key();
    expect((await call("POST", `/site-transfers/${id}/ship`, sup, { idempotencyKey: k, carrier: "Own truck" })).statusCode).toBe(200);
    expect((await call("POST", `/site-transfers/${id}/ship`, sup, { idempotencyKey: k })).json().status).toBe("in_transit"); // a repeat gets the first answer
    expect(await onHand(w.siteId)).toBe(2); // 8 left the source, once
    const list = (await call("GET", "/site-transfers", sup)).json().transfers[0];
    expect(list.status).toBe("in_transit");
    expect(list.lines[0].quantity).toBe(8);
    expect(list.lines[0].lots.map((l: { lot: string; quantity: number }) => [l.lot, l.quantity])).toEqual([["L-SOON", 4], ["L-LATE", 4]]);

    // 8 shipped: 5 arrive, 1 is damaged, 2 are missing
    const line = list.lines[0].id as string;
    expect((await call("POST", `/site-transfers/${id}/receive`, sup, { lines: [{ lineId: line, received: 5, damaged: 1 }] })).json().error).toBe("location_required");
    const got = await call("POST", `/site-transfers/${id}/receive`, sup, { idempotencyKey: key(), lines: [{ lineId: line, locationId: dock, received: 5, damaged: 1 }] });
    expect(got.json()).toMatchObject({ status: "received", received: 5, damaged: 1, missing: 2 });
    const there = (await ctx.db.query("SELECT lot, total, expires_at FROM inventory WHERE site_id = $1 ORDER BY lot", [bos])).rows;
    expect(there.map((r) => [r.lot, r.total])).toEqual([["L-LATE", 1], ["L-SOON", 4]]); // earliest expiry is received first, lots keep their names
    expect(new Date(there[1].expires_at).getUTCFullYear()).toBe(2029);
    const done = (await call("GET", "/site-transfers", sup)).json().transfers[0];
    expect(done.lines[0]).toMatchObject({ shipped: 8, received: 5, damaged: 1, missing: 2 });
    expect((await call("POST", `/site-transfers/${id}/receive`, sup, { lines: [{ lineId: line, locationId: dock, received: 1, damaged: 0 }] })).json().error).toBe("wrong_status");
    const ledger = (await ctx.db.query("SELECT reason, sum(delta)::int AS n FROM ledger WHERE ref = $1 GROUP BY reason ORDER BY reason", [number])).rows;
    expect(ledger).toEqual([{ reason: "Inter-site in", n: 5 }, { reason: "Inter-site out", n: -8 }]);
  });

  it("refuses what cannot be shipped, and moves nothing when one line is short", async () => {
    const { bos } = await twoSites();
    const w = ctx.world;
    await stock(w.siteId, w.locationId, 3);
    await ctx.db.query("UPDATE inventory SET hold = 'quarantine' WHERE site_id = $1", [w.siteId]);
    await stock(w.siteId, w.location2Id, 5, "OK");
    const sup = await as("Supervisor");
    const { id } = (await call("POST", "/site-transfers", sup, { fromSiteId: w.siteId, toSiteId: bos, lines: [{ productId: w.productId, quantity: 6 }] })).json();
    const r = await call("POST", `/site-transfers/${id}/ship`, sup, {});
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("insufficient_stock");
    expect(await onHand(w.siteId)).toBe(8);
    expect((await ctx.db.query("SELECT status FROM site_transfers")).rows[0].status).toBe("requested");
    expect((await call("POST", "/site-transfers", sup, { fromSiteId: w.siteId, toSiteId: w.siteId, lines: [{ productId: w.productId, quantity: 1 }] })).json().error).toBe("same_site");
  });

  it("is limited to the sites a person works in, and to the roles that may do each step", async () => {
    const { bos, dock } = await twoSites();
    const w = ctx.world;
    await stock(w.siteId, w.locationId, 10);
    const mgr = await as("Manager"); // works in ATL only
    const made = (await call("POST", "/site-transfers", mgr, { fromSiteId: w.siteId, toSiteId: bos, lines: [{ productId: w.productId, quantity: 4 }] })).json();
    expect((await call("POST", "/site-transfers", mgr, { fromSiteId: bos, toSiteId: w.siteId, lines: [{ productId: w.productId, quantity: 1 }] })).statusCode).toBe(404);
    expect((await call("POST", "/site-transfers", await as("Viewer"), { fromSiteId: w.siteId, toSiteId: bos, lines: [{ productId: w.productId, quantity: 1 }] })).statusCode).toBe(403);
    expect((await call("POST", `/site-transfers/${made.id}/ship`, mgr, {})).statusCode).toBe(200);
    const line = (await call("GET", "/site-transfers", mgr)).json().transfers[0].lines[0].id;
    // the manager cannot receive at a site they do not work in; the operator there can
    expect((await call("POST", `/site-transfers/${made.id}/receive`, mgr, { lines: [{ lineId: line, locationId: dock, received: 4 }] })).statusCode).toBe(404);
    expect((await call("POST", `/site-transfers/${made.id}/receive`, await as("Operator"), { lines: [{ lineId: line, locationId: dock, received: 4 }] })).statusCode).toBe(200);
    // someone who works in neither site does not see it
    const other = await seedWorld(ctx.db, "other");
    const o = (await login(ctx.app, other.users.Admin.email, "other")).cookie;
    expect((await call("GET", "/site-transfers", o)).json().transfers).toEqual([]);
    expect((await call("POST", `/site-transfers/${made.id}/cancel`, o, {})).statusCode).toBe(404);
  });

  it("puts a cancelled shipment back on the shelves it came from", async () => {
    const { bos } = await twoSites();
    const w = ctx.world;
    await stock(w.siteId, w.locationId, 5, "A", "2029-02-02");
    const sup = await as("Supervisor");
    const { id } = (await call("POST", "/site-transfers", sup, { fromSiteId: w.siteId, toSiteId: bos, lines: [{ productId: w.productId, quantity: 5 }] })).json();
    await call("POST", `/site-transfers/${id}/ship`, sup, {});
    expect(await onHand(w.siteId)).toBe(0);
    expect((await call("POST", `/site-transfers/${id}/cancel`, sup, {})).json()).toMatchObject({ status: "cancelled", returned: 5 });
    const back = (await ctx.db.query("SELECT location_id, lot, total FROM inventory WHERE site_id = $1", [w.siteId])).rows[0];
    expect(back).toMatchObject({ location_id: w.locationId, lot: "A", total: 5 });
    expect((await call("POST", `/site-transfers/${id}/cancel`, sup, {})).json().error).toBe("wrong_status");
  });
});

describe("the network of sites", () => {
  it("shows each site, the stock side by side, and where stock could be moved", async () => {
    const { bos, dock } = await twoSites();
    const w = ctx.world;
    await ctx.db.query("UPDATE products SET min_stock = 10, max_stock = 40 WHERE id = $1", [w.productId]);
    await stock(w.siteId, w.locationId, 30);
    await stock(bos, dock, 4);
    const sup = await as("Supervisor");
    const sites = (await call("GET", "/network/sites", sup)).json().sites;
    expect(sites.map((s: { code: string; units: number }) => [s.code, s.units])).toEqual([["ATL", 30], ["BOS", 4]]);
    expect(sites.find((s: { code: string }) => s.code === "BOS").belowMin).toBe(1);
    const grid = (await call("GET", "/network/stock?q=widget", sup)).json();
    expect(grid.products[0].sites.map((s: { onHand: number }) => s.onHand)).toEqual([30, 4]);
    const first = (await call("GET", "/network/suggestions", sup)).json().suggestions;
    expect(first).toEqual([expect.objectContaining({ sku: "WIDGET-1", fromSiteId: w.siteId, toSiteId: bos, quantity: 6 })]);
    // once a transfer for it is on the way, it is no longer suggested
    const { id } = (await call("POST", "/site-transfers", sup, { fromSiteId: w.siteId, toSiteId: bos, lines: [{ productId: w.productId, quantity: 6 }] })).json();
    await call("POST", `/site-transfers/${id}/ship`, sup, {});
    expect((await call("GET", "/network/suggestions", sup)).json().suggestions).toEqual([]);
    expect((await call("GET", "/network/sites", sup)).json().sites.find((s: { code: string }) => s.code === "BOS").incoming).toBe(6);
    // the manager sees only ATL, so nothing to compare with
    const mgr = await as("Manager");
    expect((await call("GET", "/network/sites", mgr)).json().sites).toHaveLength(1);
    expect((await call("GET", "/network/suggestions", mgr)).json().suggestions).toEqual([]);
  });
});

describe("one login for several companies", () => {
  const beta = async () => { const b = await seedWorld(ctx.db, "beta"); return b; };
  const me = async (cookie: string) => (await call("GET", "/auth/me", cookie)).json();

  it("links two accounts after both passwords, switches without signing in again, and unlinks", async () => {
    const b = await beta();
    const a = await as("Admin");
    expect((await call("GET", "/auth/companies", a)).json().companies).toHaveLength(1);
    const bad = await call("POST", "/auth/companies/link", a, { tenant: "beta", email: b.users.Admin.email, password: "wrong password!!" });
    expect(bad.statusCode).toBe(401);
    expect((await call("POST", "/auth/companies/link", a, { tenant: "acme", email: ctx.world.users.Manager.email, password: "correct horse battery" })).json().error).toBe("same_company");
    const linked = await call("POST", "/auth/companies/link", a, { tenant: "beta", email: b.users.Admin.email, password: "correct horse battery" });
    expect(linked.statusCode).toBe(200);
    const list = (await call("GET", "/auth/companies", a)).json().companies;
    expect(list.map((c: { slug: string; current: boolean }) => [c.slug, c.current])).toEqual([["acme", true], ["beta", false]]);

    const sw = await call("POST", "/auth/companies/switch", a, { userId: b.users.Admin.id });
    expect(sw.statusCode).toBe(200);
    const set = sw.headers["set-cookie"];
    const cookie = (Array.isArray(set) ? set[0] : set)!.split(";")[0];
    expect((await me(cookie)).tenantId).toBe(b.tenantId);
    expect((await call("GET", "/auth/me", a)).statusCode).toBe(401); // the old session is closed
    // the new session works as the other company, and only as it
    expect((await call("GET", "/sites", cookie)).json().sites.map((s: { id: string }) => s.id)).toEqual([b.siteId]);
    expect((await call("GET", "/auth/companies", cookie)).json().companies.map((c: { current: boolean }) => c.current)).toEqual([false, true]);
    // and back again
    const back = await call("POST", "/auth/companies/switch", cookie, { userId: ctx.world.users.Admin.id });
    const c2 = (Array.isArray(back.headers["set-cookie"]) ? back.headers["set-cookie"][0] : back.headers["set-cookie"])!.split(";")[0];
    expect((await me(c2)).tenantId).toBe(ctx.world.tenantId);

    expect((await call("POST", `/auth/companies/${b.users.Admin.id}/unlink`, c2, {})).statusCode).toBe(200);
    expect((await call("GET", "/auth/companies", c2)).json().companies).toHaveLength(1);
    expect((await call("POST", "/auth/companies/switch", c2, { userId: b.users.Admin.id })).statusCode).toBe(404);
  });

  it("never switches into an account that is not linked, nor links one person's two accounts in one company", async () => {
    const b = await beta();
    const a = await as("Admin");
    expect((await call("POST", "/auth/companies/switch", a, { userId: b.users.Admin.id })).statusCode).toBe(404);
    await call("POST", "/auth/companies/link", a, { tenant: "beta", email: b.users.Admin.email, password: "correct horse battery" });
    // a second beta account cannot join the same person's group
    const again = await call("POST", "/auth/companies/link", a, { tenant: "beta", email: b.users.Manager.email, password: "correct horse battery" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("already_linked_company");
    // a switched-off account cannot be switched into
    await ctx.db.query("UPDATE users SET active = false WHERE id = $1", [b.users.Admin.id]);
    expect((await call("POST", "/auth/companies/switch", a, { userId: b.users.Admin.id })).statusCode).toBe(404);
  });

  it("shows the linked companies side by side, each as that account sees it", async () => {
    const b = await beta();
    await stock(ctx.world.siteId, ctx.world.locationId, 7);
    await ctx.db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, total) VALUES ($1,$2,$3,(SELECT id FROM locations WHERE site_id = $2 LIMIT 1),11)", [b.tenantId, b.siteId, b.productId]);
    const a = await as("Admin");
    await call("POST", "/auth/companies/link", a, { tenant: "beta", email: b.users.Admin.email, password: "correct horse battery" });
    const { companies } = (await call("GET", "/network/companies", a)).json();
    expect(companies.map((c: { slug: string; units: number; current: boolean }) => [c.slug, c.units, c.current])).toEqual([["acme", 7, true], ["beta", 11, false]]);
    // a company's own link table cannot be read directly
    await expect(ctx.app.inject({ method: "GET", url: "/network/companies", headers: { cookie: "" } }).then((r) => r.statusCode)).resolves.toBe(401);
  });
});
