import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches, postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
async function setup(qty = 10) {
  const w = ctx.world;
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: qty, reason: "Receipt" }));
  const inventoryId = (await ctx.db.query("SELECT id FROM inventory")).rows[0].id as string;
  const ck = async (r: "Operator" | "Manager" | "Admin" | "Supervisor") => (await login(ctx.app, w.users[r].email)).cookie;
  const call = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}${path}`, headers: { cookie }, payload });
  return { w, inventoryId, ck, call };
}
const total = async () => (await ctx.db.query("SELECT total FROM inventory")).rows[0].total as number;

describe("adjustments", () => {
  it("changes nothing until a different, senior person approves", async () => {
    const { inventoryId, ck, call } = await setup();
    const r = await call("/adjustments", await ck("Operator"), { kind: "adjustment", inventoryId, delta: -3, reason: "Damaged in aisle" });
    expect(r.statusCode).toBe(201);
    expect(await total()).toBe(10);
    const id = r.json().id;
    expect((await call(`/adjustments/${id}/approve`, await ck("Supervisor"))).statusCode).toBe(403); // below Manager
    expect((await call(`/adjustments/${id}/approve`, await ck("Manager"))).json().status).toBe("approved");
    expect(await total()).toBe(7);
    expect((await call(`/adjustments/${id}/approve`, await ck("Manager"))).statusCode).toBe(409);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
  });
  it("nobody approves their own request, and the database agrees", async () => {
    const { w, inventoryId, ck, call } = await setup();
    const mgr = await ck("Manager");
    const id = (await call("/adjustments", mgr, { kind: "adjustment", inventoryId, delta: 5, reason: "Found stock" })).json().id;
    expect((await call(`/adjustments/${id}/approve`, mgr)).statusCode).toBe(403);
    await expect(ctx.db.query("UPDATE adjustments SET status='approved', decided_by = requested_by WHERE id = $1", [id])).rejects.toThrow();
    expect(await total()).toBe(10);
    void w;
  });
  it("rejecting leaves stock alone; a removal below zero is refused at approval", async () => {
    const { inventoryId, ck, call } = await setup(2);
    const op = await ck("Operator"), mgr = await ck("Manager");
    const a = (await call("/adjustments", op, { kind: "adjustment", inventoryId, delta: -1, reason: "Mistake" })).json().id;
    expect((await call(`/adjustments/${a}/reject`, mgr)).json().status).toBe("rejected");
    const b = (await call("/adjustments", op, { kind: "adjustment", inventoryId, delta: -9, reason: "Too many" })).json().id;
    expect((await call(`/adjustments/${b}/approve`, mgr)).statusCode).toBe(409);
    expect(await total()).toBe(2);
  });
  it("a cycle count corrects to the counted quantity, measured against current stock", async () => {
    const { w, inventoryId, ck, call } = await setup(10);
    const id = (await call("/adjustments", await ck("Operator"), { kind: "count", inventoryId, countedQty: 8 })).json().id;
    await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 5, reason: "Receipt" })); // stock moved meanwhile
    await call(`/adjustments/${id}/approve`, await ck("Manager"));
    expect(await total()).toBe(8);
    expect(await ledgerMismatches(ctx.db, w.tenantId)).toEqual([]);
  });
  it("validates the request", async () => {
    const { inventoryId, ck, call } = await setup();
    const op = await ck("Operator");
    expect((await call("/adjustments", op, { kind: "adjustment", inventoryId, delta: 0, reason: "none" })).statusCode).toBe(400);
    expect((await call("/adjustments", op, { kind: "adjustment", inventoryId: "00000000-0000-0000-0000-000000000000", delta: 1, reason: "ghost" })).statusCode).toBe(404);
  });
});

describe("returns", () => {
  it("restocked units are available; damaged ones go on hold; retries do not double count", async () => {
    const { w, ck, call } = await setup(0 + 1);
    const op = await ck("Operator");
    const base = { productId: w.productId, locationId: w.location2Id, quantity: 2, orderNumber: "SO-9" };
    expect((await call("/returns", op, { ...base, disposition: "restock", idempotencyKey: "return-key-1" })).statusCode).toBe(201);
    expect((await call("/returns", op, { ...base, disposition: "restock", idempotencyKey: "return-key-1" })).json().replayed).toBe(true);
    expect((await call("/returns", op, { ...base, lot: "BAD", disposition: "damaged", idempotencyKey: "return-key-2" })).statusCode).toBe(201);
    const { rows } = await ctx.db.query("SELECT lot, total, hold FROM inventory WHERE location_id = $1 ORDER BY lot", [w.location2Id]);
    expect(rows).toEqual([{ lot: "", total: 2, hold: null }, { lot: "BAD", total: 2, hold: "damaged" }]);
    const viewer = (await login(ctx.app, w.users.Viewer.email)).cookie;
    expect((await call("/returns", viewer, { ...base, disposition: "restock", idempotencyKey: "return-key-3" })).statusCode).toBe(403);
  });
});
