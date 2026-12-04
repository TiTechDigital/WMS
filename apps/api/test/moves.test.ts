import { expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches, postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
async function setup(qty = 10) {
  const w = ctx.world;
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: qty, reason: "Receipt" }));
  const id = (await ctx.db.query("SELECT id FROM inventory")).rows[0].id as string;
  const cookie = (await login(ctx.app, w.users.Supervisor.email)).cookie;
  const call = (path: string, payload: object, c = cookie) => ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}${path}`, headers: { cookie: c }, payload });
  return { w, id, call };
}

it("transfers move units atomically and keep the ledger consistent", async () => {
  const { w, id, call } = await setup();
  const r = await call("/transfers", { inventoryId: id, toLocationId: w.location2Id, quantity: 4, idempotencyKey: "transfer-key-1" });
  expect(r.statusCode).toBe(200);
  const { rows } = await ctx.db.query("SELECT l.code, i.total FROM inventory i JOIN locations l ON l.id = i.location_id ORDER BY l.code");
  expect(rows).toEqual([{ code: "A-01", total: 6 }, { code: "B-01", total: 4 }]);
  expect((await call("/transfers", { inventoryId: id, toLocationId: w.location2Id, quantity: 4, idempotencyKey: "transfer-key-1" })).json().replayed).toBe(true);
  expect((await ctx.db.query("SELECT sum(total)::int AS n FROM inventory")).rows[0].n).toBe(10);
  expect(await ledgerMismatches(ctx.db, w.tenantId)).toEqual([]);
});
it("a transfer that cannot complete changes nothing", async () => {
  const { w, id, call } = await setup(3);
  expect((await call("/transfers", { inventoryId: id, toLocationId: w.location2Id, quantity: 5 })).statusCode).toBe(409);
  expect((await call("/transfers", { inventoryId: id, toLocationId: w.locationId, quantity: 1 })).statusCode).toBe(422);
  expect((await ctx.db.query("SELECT count(*)::int AS n FROM ledger")).rows[0].n).toBe(1);
});
it("held stock cannot move or be allocated, and release needs the Supervisor role", async () => {
  const { w, id, call } = await setup();
  expect((await call(`/inventory/${id}/hold`, { hold: "quarantine", reason: "Recall" })).statusCode).toBe(200);
  expect((await call("/transfers", { inventoryId: id, toLocationId: w.location2Id, quantity: 1 })).statusCode).toBe(409);
  const op = (await login(ctx.app, w.users.Operator.email)).cookie;
  expect((await call(`/inventory/${id}/hold`, { hold: null, reason: "ok" }, op)).statusCode).toBe(403);
  expect((await call(`/inventory/${id}/hold`, { hold: null, reason: "Cleared" })).json().hold).toBeNull();
  expect((await ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'stock.%' ORDER BY id")).rows.map((r) => r.action)).toEqual(["stock.held", "stock.released"]);
});
