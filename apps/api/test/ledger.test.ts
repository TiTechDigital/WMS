import { describe, expect, it } from "vitest";
import { useApp, login } from "./helpers.js";
import { withTx } from "../src/db.js";
import { ledgerMismatches, postMovement, release, reserve } from "../src/services/ledger.js";

const ctx = useApp();
const mv = (delta: number, extra: Record<string, unknown> = {}) => ({
  tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId,
  delta, reason: "test", ...extra,
});
const post = (delta: number, extra: Record<string, unknown> = {}) => withTx(ctx.db, (tx) => postMovement(tx, mv(delta, extra) as never));
const invRow = async () => (await ctx.db.query("SELECT * FROM inventory")).rows[0];

describe("postMovement", () => {
  it("receives, removes and records every change", async () => {
    await post(10); await post(-4);
    expect((await invRow()).total).toBe(6);
    const { rows } = await ctx.db.query("SELECT delta, balance FROM ledger ORDER BY id");
    expect(rows).toEqual([{ delta: 10, balance: 10 }, { delta: -4, balance: 6 }]);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
  });
  it("refuses to go negative or remove stock that does not exist", async () => {
    await expect(post(-1)).rejects.toMatchObject({ code: "insufficient_stock" });
    await post(3);
    await expect(post(-4)).rejects.toMatchObject({ code: "insufficient_stock" });
    expect((await invRow()).total).toBe(3);
  });
  it("rejects zero and fractional quantities", async () => {
    await expect(post(0)).rejects.toMatchObject({ code: "invalid_quantity" });
    await expect(post(1.5)).rejects.toMatchObject({ code: "invalid_quantity" });
  });
  it("is idempotent: a retry returns the first result and posts once", async () => {
    const a = await post(5, { idempotencyKey: "key-12345678" });
    const b = await post(5, { idempotencyKey: "key-12345678" });
    expect(a.replayed).toBe(false); expect(b.replayed).toBe(true);
    expect(b.entry.id).toBe(a.entry.id);
    expect((await invRow()).total).toBe(5);
    await expect(post(6, { idempotencyKey: "key-12345678" })).rejects.toMatchObject({ code: "idempotency_mismatch" });
  });
  it("concurrent retries of one key still post once", async () => {
    const r = await Promise.all(Array.from({ length: 8 }, () => post(7, { idempotencyKey: "same-key-1234" })));
    expect(r.filter((x) => !x.replayed)).toHaveLength(1);
    expect((await invRow()).total).toBe(7);
  });
  it("concurrent removals never oversell", async () => {
    await post(10);
    const r = await Promise.allSettled(Array.from({ length: 20 }, () => post(-1)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(10);
    expect((await invRow()).total).toBe(0);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
  });
  it("keeps lots separate and rejects other tenants' locations", async () => {
    await post(5, { lot: "L1" }); await post(3, { lot: "L2" });
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM inventory")).rows[0].n).toBe(2);
    await expect(post(1, { locationId: "00000000-0000-0000-0000-000000000000" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("reservations", () => {
  it("reserve and release respect availability, and reserved stock cannot be removed", async () => {
    await post(10);
    const id = (await invRow()).id as string, t = ctx.world.tenantId;
    await withTx(ctx.db, (tx) => reserve(tx, { tenantId: t, inventoryId: id, quantity: 8 }));
    await expect(withTx(ctx.db, (tx) => reserve(tx, { tenantId: t, inventoryId: id, quantity: 3 }))).rejects.toMatchObject({ code: "insufficient_stock" });
    await expect(post(-5)).rejects.toMatchObject({ code: "stock_reserved" });
    await withTx(ctx.db, (tx) => release(tx, { tenantId: t, inventoryId: id, quantity: 8 }));
    await expect(withTx(ctx.db, (tx) => release(tx, { tenantId: t, inventoryId: id, quantity: 1 }))).rejects.toMatchObject({ code: "invalid_quantity" });
    await post(-5);
    expect((await invRow()).total).toBe(5);
  });
  it("concurrent reservations never exceed what is free", async () => {
    await post(5);
    const id = (await invRow()).id as string, t = ctx.world.tenantId;
    const r = await Promise.allSettled(Array.from({ length: 12 }, () => withTx(ctx.db, (tx) => reserve(tx, { tenantId: t, inventoryId: id, quantity: 1 }))));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(5);
    expect((await invRow()).reserved).toBe(5);
  });
});

describe("database guarantees", () => {
  it("the ledger and audit log cannot be edited or deleted", async () => {
    await post(2);
    await expect(ctx.db.query("UPDATE ledger SET delta = 99")).rejects.toThrow(/append-only|not allowed|forbid/i);
    await expect(ctx.db.query("DELETE FROM ledger")).rejects.toThrow();
    await ctx.db.query("INSERT INTO audit_log(tenant_id, action, entity) VALUES ($1,'x','y')", [ctx.world.tenantId]);
    await expect(ctx.db.query("UPDATE audit_log SET action = 'z'")).rejects.toThrow();
    await expect(ctx.db.query("DELETE FROM audit_log")).rejects.toThrow();
  });
  it("CHECK constraints stop bad stock rows even when SQL bypasses the service", async () => {
    await post(2);
    await expect(ctx.db.query("UPDATE inventory SET total = -1")).rejects.toThrow();
    await expect(ctx.db.query("UPDATE inventory SET reserved = 3")).rejects.toThrow();
  });
});

describe("stock routes", () => {
  it("enforces permissions, site access and tenant isolation", async () => {
    const w = ctx.world, url = `/sites/${w.siteId}/stock/movements`;
    const body = { productId: w.productId, locationId: w.locationId, delta: 5, reason: "Receipt" };
    const viewer = await login(ctx.app, w.users.Viewer.email);
    expect((await ctx.app.inject({ method: "POST", url, headers: { cookie: viewer.cookie }, payload: body })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "POST", url, payload: body })).statusCode).toBe(401);
    const operator = await login(ctx.app, w.users.Operator.email);
    expect((await ctx.app.inject({ method: "POST", url, headers: { cookie: operator.cookie }, payload: body })).statusCode).toBe(403);
    const manager = await login(ctx.app, w.users.Manager.email);
    const ok = await ctx.app.inject({ method: "POST", url, headers: { cookie: manager.cookie }, payload: body });
    expect(ok.statusCode).toBe(201);
    const inv = await ctx.app.inject({ method: "GET", url: `/sites/${w.siteId}/inventory`, headers: { cookie: viewer.cookie } });
    expect(inv.json().inventory[0]).toMatchObject({ sku: "WIDGET-1", total: 5, available: 5 });
    const led = await ctx.app.inject({ method: "GET", url: `/sites/${w.siteId}/ledger`, headers: { cookie: viewer.cookie } });
    expect(led.statusCode).toBe(200);

    // a user who is not assigned to the site is refused
    await ctx.db.query("DELETE FROM user_sites WHERE user_id = $1", [w.users.Manager.id]);
    expect((await ctx.app.inject({ method: "POST", url, headers: { cookie: manager.cookie }, payload: body })).statusCode).toBe(404);

    // another tenant cannot see this site (404, not 403, so existence is not revealed)'s data
    const { seedWorld } = await import("./helpers.js");
    const other = await seedWorld(ctx.db, "globex");
    const o = await login(ctx.app, other.users.Admin.email, "globex");
    expect((await ctx.app.inject({ method: "GET", url: `/sites/${w.siteId}/inventory`, headers: { cookie: o.cookie } })).statusCode).toBe(404);
    const prods = await ctx.app.inject({ method: "GET", url: "/products", headers: { cookie: o.cookie } });
    expect(prods.json().products.every((p: { sku: string }) => p.sku === "WIDGET-1")).toBe(true);
    expect(prods.json().products).toHaveLength(1);
  });
  it("creates products with validation and rejects duplicate SKUs", async () => {
    const w = ctx.world, a = await login(ctx.app, w.users.Manager.email);
    const mk = (p: object) => ctx.app.inject({ method: "POST", url: "/products", headers: { cookie: a.cookie }, payload: p });
    expect((await mk({ sku: "ab-1", name: "Thing" })).statusCode).toBe(201);
    expect((await mk({ sku: "AB-1", name: "Thing" })).statusCode).toBe(409);
    expect((await mk({ sku: "!!", name: "" })).statusCode).toBe(400);
    const op = await login(ctx.app, w.users.Operator.email);
    expect((await ctx.app.inject({ method: "POST", url: "/products", headers: { cookie: op.cookie }, payload: { sku: "ZZ-9", name: "x" } })).statusCode).toBe(403);
  });
});

describe("read models for the frontend", () => {
  it("lists locations and returns ids needed to link stock to products and locations", async () => {
    await post(4);
    const c = (await login(ctx.app, ctx.world.users.Viewer.email)).cookie;
    const locs = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/locations`, headers: { cookie: c } })).json().locations;
    expect(locs.map((l: { code: string }) => l.code)).toEqual(["A-01", "B-01"]);
    const inv = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/inventory`, headers: { cookie: c } })).json().inventory[0];
    expect(inv).toMatchObject({ productId: ctx.world.productId, locationId: ctx.world.locationId, total: 4 });
    const prod = (await ctx.app.inject({ method: "GET", url: "/products", headers: { cookie: c } })).json().products[0];
    expect(prod).toMatchObject({ sku: "WIDGET-1", uom: "EA", unitsPerCase: 1 });
  });
});
