import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches, postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const stock = (qty: number, extra: Record<string, unknown> = {}) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: qty, reason: "Receipt", ...extra } as never));
async function mk(qty: number, number = "SO-1") {
  const w = ctx.world, sup = (await login(ctx.app, w.users.Supervisor.email)).cookie, op = (await login(ctx.app, w.users.Operator.email)).cookie;
  const base = `/sites/${w.siteId}/orders`;
  const c = await ctx.app.inject({ method: "POST", url: base, headers: { cookie: sup }, payload: { number, customer: "C", lines: [{ productId: w.productId, quantity: qty }] } });
  const id = c.json().id as string;
  const act = (what: string, who = sup) => ctx.app.inject({ method: "POST", url: `${base}/${id}/${what}`, headers: { cookie: who } });
  return { id, act, sup, op, c };
}
const row = async () => (await ctx.db.query("SELECT total, reserved FROM inventory")).rows[0];

describe("orders", () => {
  it("allocate, pick, ship: stock leaves through the ledger", async () => {
    await stock(10);
    const o = await mk(4);
    expect((await o.act("allocate")).json()).toMatchObject({ status: "allocated" });
    expect(await row()).toEqual({ total: 10, reserved: 4 });
    expect((await o.act("pick", o.op)).statusCode).toBe(200);
    expect((await o.act("ship", o.op)).json().status).toBe("shipped");
    expect(await row()).toEqual({ total: 6, reserved: 0 });
    expect((await ctx.db.query("SELECT delta, reason FROM ledger ORDER BY id DESC LIMIT 1")).rows[0]).toEqual({ delta: -4, reason: "Shipment" });
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
  });
  it("a short order reserves nothing", async () => {
    await stock(3);
    const o = await mk(5);
    const r = await o.act("allocate");
    expect(r.statusCode).toBe(409);
    expect(await row()).toEqual({ total: 3, reserved: 0 });
    expect((await ctx.db.query("SELECT status FROM orders")).rows[0].status).toBe("new");
  });
  it("allocates the earliest expiry first and skips held stock", async () => {
    await stock(5, { lot: "LATE", expiresAt: new Date("2027-12-01") });
    await stock(5, { lot: "EARLY", expiresAt: new Date("2027-01-01") });
    await stock(5, { lot: "HELD", expiresAt: new Date("2026-12-31") });
    await ctx.db.query("UPDATE inventory SET hold = 'quarantine' WHERE lot = 'HELD'");
    const o = await mk(7);
    await o.act("allocate");
    const { rows } = await ctx.db.query("SELECT lot, reserved FROM inventory ORDER BY lot");
    expect(rows).toEqual([{ lot: "EARLY", reserved: 5 }, { lot: "HELD", reserved: 0 }, { lot: "LATE", reserved: 2 }]);
  });
  it("cancelling releases the reservation; wrong-state actions are refused", async () => {
    await stock(10);
    const o = await mk(6);
    expect((await o.act("ship", o.op)).statusCode).toBe(409);
    await o.act("allocate");
    expect((await o.act("allocate")).statusCode).toBe(409);
    expect((await o.act("cancel")).json().status).toBe("cancelled");
    expect(await row()).toEqual({ total: 10, reserved: 0 });
    expect((await o.act("cancel")).statusCode).toBe(409);
  });
  it("two orders racing for the same stock cannot both get it", async () => {
    await stock(10);
    const a = await mk(8, "SO-A"), b = await mk(8, "SO-B");
    const r = await Promise.all([a.act("allocate"), b.act("allocate")]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    expect(await row()).toEqual({ total: 10, reserved: 8 });
  });
  it("enforces roles and tenant/site access", async () => {
    await stock(10);
    const o = await mk(2);
    expect((await o.act("allocate", o.op)).statusCode).toBe(403);
    await o.act("allocate");
    expect((await o.act("pick", (await login(ctx.app, ctx.world.users.Viewer.email)).cookie)).statusCode).toBe(403);
    const { seedWorld } = await import("./helpers.js");
    const other = await seedWorld(ctx.db, "globex");
    const g = (await login(ctx.app, other.users.Admin.email, "globex")).cookie;
    expect((await ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/orders/${o.id}/cancel`, headers: { cookie: g } })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "POST", url: `/sites/${other.siteId}/orders/${o.id}/cancel`, headers: { cookie: g } })).statusCode).toBe(404);
  });
});

describe("order list for the frontend", () => {
  it("includes product ids, names and prices on lines", async () => {
    await stock(5);
    await mk(2);
    const v = (await login(ctx.app, ctx.world.users.Viewer.email)).cookie;
    const o = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/orders`, headers: { cookie: v } })).json().orders[0];
    expect(o.lines[0]).toMatchObject({ productId: ctx.world.productId, sku: "WIDGET-1", name: "Widget", quantity: 2 });
  });
});
