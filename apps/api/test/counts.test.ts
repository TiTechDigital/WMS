import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches, postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Manager" | "Admin" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const post = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
async function setup() {
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 10, reason: "Receipt" }));
  const inv = (await ctx.db.query("SELECT id FROM inventory")).rows[0].id as string;
  const sup = await as("Supervisor");
  const id = (await post("/counts", sup, { number: "CC-1", name: "Aisle A", inventoryIds: [inv] })).json().id as string;
  return { inv, sup, id };
}

describe("cycle counts", () => {
  it("schedule → count → review → approve by someone else posts the variance", async () => {
    const { inv, sup, id } = await setup();
    const op = await as("Operator"), mgr = await as("Manager");
    expect((await post(`/counts/${id}/start`, op)).json().status).toBe("in_progress");
    expect((await post(`/counts/${id}/submit`, op)).statusCode).toBe(422); // nothing counted yet
    await post(`/counts/${id}/record`, op, { inventoryId: inv, counted: 8 });
    expect((await post(`/counts/${id}/submit`, op)).json()).toMatchObject({ status: "review", variances: 1 });
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(10); // nothing posted yet
    expect((await post(`/counts/${id}/approve`, sup)).statusCode).toBe(403); // Supervisor is below Manager
    expect((await post(`/counts/${id}/approve`, mgr)).json()).toMatchObject({ status: "completed", posted: 1 });
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(8);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
  });
  it("a count with no variance completes on submit and posts nothing", async () => {
    const { inv, id } = await setup();
    const op = await as("Operator");
    await post(`/counts/${id}/start`, op); await post(`/counts/${id}/record`, op, { inventoryId: inv, counted: 10 });
    expect((await post(`/counts/${id}/submit`, op)).json().status).toBe("completed");
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM ledger")).rows[0].n).toBe(1);
  });
  it("the counter cannot approve their own count, and the database agrees", async () => {
    const { inv, id } = await setup();
    const mgr = await as("Manager");
    await post(`/counts/${id}/start`, mgr); await post(`/counts/${id}/record`, mgr, { inventoryId: inv, counted: 5 });
    await post(`/counts/${id}/submit`, mgr);
    expect((await post(`/counts/${id}/approve`, mgr)).statusCode).toBe(403);
    await expect(ctx.db.query("UPDATE count_sheets SET approved_by = counted_by")).rejects.toThrow();
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(10);
  });
  it("recount clears variance lines; stock that moved meanwhile is corrected to the count", async () => {
    const { inv, id } = await setup();
    const op = await as("Operator"), mgr = await as("Manager");
    await post(`/counts/${id}/start`, op); await post(`/counts/${id}/record`, op, { inventoryId: inv, counted: 7 }); await post(`/counts/${id}/submit`, op);
    expect((await post(`/counts/${id}/recount`, mgr)).json().status).toBe("in_progress");
    expect((await ctx.db.query("SELECT counted FROM count_lines")).rows[0].counted).toBeNull();
    await post(`/counts/${id}/record`, op, { inventoryId: inv, counted: 9 }); await post(`/counts/${id}/submit`, op);
    await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 4, reason: "Receipt" }));
    await post(`/counts/${id}/approve`, mgr);
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(9);
  });
  it("enforces states, roles, and lists lines with the expected quantity", async () => {
    const { inv, sup, id } = await setup();
    const op = await as("Operator");
    expect((await post(`/counts/${id}/record`, op, { inventoryId: inv, counted: 1 })).statusCode).toBe(409); // not started
    expect((await post("/counts", op, { number: "CC-2", name: "x", inventoryIds: [inv] })).statusCode).toBe(403);
    expect((await post("/counts", sup, { number: "CC-1", name: "dup", inventoryIds: [inv] })).statusCode).toBe(409);
    const list = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/counts`, headers: { cookie: await as("Viewer") } })).json().counts[0];
    expect(list).toMatchObject({ number: "CC-1", status: "scheduled", createdBy: "Test Supervisor" });
    expect(list.lines[0]).toMatchObject({ inventoryId: inv, expected: 10, counted: null, sku: "WIDGET-1" });
    expect((await post(`/counts/${id}/cancel`, sup)).json().status).toBe("cancelled");
    expect((await post(`/counts/${id}/start`, op)).statusCode).toBe(409);
  });
});
