import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement, ledgerMismatches } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Supervisor") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = (method: "GET" | "POST", path: string, cookie: string, payload?: object) => ctx.app.inject({ method, url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
const stock = (qty: number, over: Record<string, unknown> = {}) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.location2Id, delta: qty, lot: "L1", reason: "Receipt", ...over } as never));
const list = async () => (await call("GET", "/lpns", await as("Viewer"))).json().lpns as { id: string; number: string; quantity: number; locationCode: string }[];

describe("LPNs", () => {
  it("labels pallet stock once and never twice", async () => {
    await stock(100);
    const op = await as("Operator");
    expect((await call("POST", "/lpns/generate", op)).json().created).toBeGreaterThan(0);
    const l = await list();
    expect(l.reduce((s, x) => s + x.quantity, 0)).toBe(100);
    expect(l[0].number).toBe("LPN-10000001");
    expect((await call("POST", "/lpns/generate", op)).json().created).toBe(0);
    await stock(10);
    expect((await call("POST", "/lpns/generate", op)).json().created).toBe(1);
    expect((await list()).reduce((s, x) => s + x.quantity, 0)).toBe(110);
  });
  it("splits and merges, with the rules", async () => {
    await stock(30);
    const op = await as("Operator");
    await call("POST", "/lpns/generate", op);
    const [a] = await list();
    expect((await call("POST", `/lpns/${a.id}/split`, op, { quantity: a.quantity })).statusCode).toBe(422);
    const s = await call("POST", `/lpns/${a.id}/split`, op, { quantity: 10 });
    expect(s.statusCode).toBe(200);
    expect((await list()).map((x) => x.quantity).sort((x, y) => x - y)).toEqual([a.quantity - 10, 10, 15]); // 30 units make two pallets of 15; the first was split
    const ids = (await list()).map((x) => x.id);
    expect((await call("POST", "/lpns/merge", op, { ids: [ids[0]] })).statusCode).toBe(400);
    expect((await call("POST", "/lpns/merge", op, { ids })).json().quantity).toBe(30);
    expect(await list()).toHaveLength(1);
  });
  it("moves an LPN through the ledger; refuses held stock, blocked locations and mixed lots", async () => {
    await stock(20);
    const op = await as("Operator");
    await call("POST", "/lpns/generate", op);
    const [a] = await list();
    const w = ctx.world;
    await ctx.db.query("UPDATE locations SET status = 'blocked' WHERE id = $1", [w.locationId]);
    expect((await call("POST", `/lpns/${a.id}/move`, op, { locationId: w.locationId })).json().error).toBe("location_unavailable");
    await ctx.db.query("UPDATE locations SET status = 'active', capacity = 5 WHERE id = $1", [w.locationId]);
    expect((await call("POST", `/lpns/${a.id}/move`, op, { locationId: w.locationId })).json().error).toBe("no_room");
    await ctx.db.query("UPDATE locations SET capacity = 0 WHERE id = $1", [w.locationId]);
    await stock(3, { locationId: w.locationId, lot: "OTHER" });
    expect((await call("POST", `/lpns/${a.id}/move`, op, { locationId: w.locationId })).json().error).toBe("lot_mixing");
    await ctx.db.query("DELETE FROM inventory WHERE location_id = $1 AND lot = 'OTHER'", [w.locationId]).catch(() => undefined);
  });
  it("a clean move changes stock and the ledger stays consistent; held stock cannot move", async () => {
    await stock(20);
    const op = await as("Operator");
    await call("POST", "/lpns/generate", op);
    const [a] = await list();
    const w = ctx.world;
    await ctx.db.query("UPDATE inventory SET hold = 'quarantine' WHERE location_id = $1", [w.location2Id]);
    expect((await call("POST", `/lpns/${a.id}/move`, op, { locationId: w.locationId })).json().error).toBe("stock_on_hold");
    await ctx.db.query("UPDATE inventory SET hold = NULL WHERE location_id = $1", [w.location2Id]);
    expect((await call("POST", `/lpns/${a.id}/move`, op, { locationId: w.locationId })).statusCode).toBe(200);
    expect((await ctx.db.query("SELECT total FROM inventory WHERE location_id = $1", [w.locationId])).rows[0].total).toBe(20);
    expect((await list())[0].locationCode).toBe("A-01");
    expect(await ledgerMismatches(ctx.db, w.tenantId)).toEqual([]);
  });
  it("LPNs shrink when stock leaves, and viewers cannot change them", async () => {
    await stock(20);
    const op = await as("Operator");
    await call("POST", "/lpns/generate", op);
    await stock(-8);
    expect((await list()).reduce((s, x) => s + x.quantity, 0)).toBe(12);
    const [a] = await list();
    expect((await call("POST", `/lpns/${a.id}/split`, op, { quantity: 4 })).statusCode).toBe(200); // settles to 12 first
    expect((await ctx.db.query("SELECT sum(quantity)::int AS n FROM lpns")).rows[0].n).toBe(12);
    expect((await call("POST", "/lpns/generate", await as("Viewer"))).statusCode).toBe(403);
  });
});
