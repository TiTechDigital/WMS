import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Supervisor") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = (method: "GET" | "POST", path: string, cookie: string, payload?: object) => ctx.app.inject({ method, url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
async function allocated(qty = 8) {
  await withTx(ctx.db, async (tx) => {
    await postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 5, lot: "L1", reason: "Receipt" });
    await postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.location2Id, delta: 20, lot: "L2", reason: "Receipt" });
  });
  await ctx.db.query("UPDATE inventory SET expires_at = now() + interval '30 days' WHERE lot = 'L1'");
  await ctx.db.query("UPDATE inventory SET expires_at = now() + interval '90 days' WHERE lot = 'L2'");
  const sup = await as("Supervisor");
  const id = (await call("POST", "/orders", sup, { number: "SO-1", customer: "Acme", lines: [{ productId: ctx.world.productId, quantity: qty }] })).json().id as string;
  await call("POST", `/orders/${id}/allocate`, sup);
  const task = (await call("GET", "/pick-tasks", sup)).json().tasks[0];
  return { id, sup, task };
}

describe("pick tasks", () => {
  it("allocating an order creates a task whose lines are its reservations", async () => {
    const { task } = await allocated();
    expect(task).toMatchObject({ number: "PICK-SO-1", status: "queued", orderNumber: "SO-1", customer: "Acme" });
    expect(task.lines.map((l: { location: string; quantity: number; picked: number }) => [l.location, l.quantity, l.picked])).toEqual([["A-01", 5, 0], ["B-01", 3, 0]]);
  });
  it("lines are confirmed one by one; the last one completes the task and picks the order", async () => {
    const { task, id } = await allocated();
    const op = await as("Operator");
    expect((await call("POST", `/pick-tasks/${task.id}/status`, op, { status: "in_progress" })).statusCode).toBe(200);
    expect((await call("POST", `/pick-tasks/${task.id}/confirm`, op, { lineId: task.lines[0].id, quantity: 99 })).json().completed).toBe(false); // capped at 5
    let t = (await call("GET", "/pick-tasks", op)).json().tasks[0];
    expect(t.status).toBe("in_progress");
    expect(t.lines[0].picked).toBe(5);
    expect(t.cart).toMatch(/^CART-/);
    expect((await ctx.db.query("SELECT status FROM orders WHERE id = $1", [id])).rows[0].status).toBe("allocated");
    expect((await call("POST", `/pick-tasks/${task.id}/confirm`, op, { lineId: task.lines[1].id, quantity: 3 })).json().completed).toBe(true);
    t = (await call("GET", "/pick-tasks", op)).json().tasks[0];
    expect(t.status).toBe("completed");
    expect((await ctx.db.query("SELECT status FROM orders WHERE id = $1", [id])).rows[0].status).toBe("picked");
    expect((await call("POST", `/pick-tasks/${task.id}/confirm`, op, { lineId: task.lines[1].id, quantity: 1 })).statusCode).toBe(409);
    expect((await call("POST", `/orders/${id}/ship`, await as("Supervisor"))).statusCode).toBe(200);
  });
  it("a short pick can carry a reason, which is written to the audit log", async () => {
    const { task } = await allocated();
    const op = await as("Operator");
    expect((await call("POST", `/pick-tasks/${task.id}/confirm`, op, { lineId: task.lines[0].id, quantity: 2, shortReason: "bogus" })).statusCode).toBe(400);
    expect((await call("POST", `/pick-tasks/${task.id}/confirm`, op, { lineId: task.lines[0].id, quantity: 2, shortReason: "damaged" })).statusCode).toBe(200);
    const a = (await ctx.db.query("SELECT details FROM audit_log WHERE action = 'pick.short'")).rows;
    expect(a).toHaveLength(1);
    expect(a[0].details).toMatchObject({ picked: 2, reason: "damaged" });
  });
  it("a picker can take an open task, but not one that is someone else's", async () => {
    const { task } = await allocated();
    const op = await as("Operator");
    expect((await call("POST", `/pick-tasks/${task.id}/claim`, await as("Viewer"), { key: "E1", name: "Sam" })).statusCode).toBe(403);
    expect((await call("POST", `/pick-tasks/${task.id}/claim`, op, { key: "E1", name: "Sam" })).statusCode).toBe(200);
    expect((await call("POST", `/pick-tasks/${task.id}/claim`, op, { key: "E1", name: "Sam" })).statusCode).toBe(200); // again: still theirs
    const other = await call("POST", `/pick-tasks/${task.id}/claim`, op, { key: "E2", name: "Kim" });
    expect(other.statusCode).toBe(409);
    expect(other.json().error).toBe("task_taken");
    expect((await call("GET", "/pick-tasks", op)).json().tasks[0]).toMatchObject({ assigneeName: "Sam" });
    expect((await call("POST", `/pick-tasks/00000000-0000-4000-8000-000000000000/claim`, op, { key: "E1", name: "Sam" })).statusCode).toBe(404);
  });
  it("pausing, assignment, other orders' lines, permissions and cancelling", async () => {
    const { task, id, sup } = await allocated();
    const op = await as("Operator");
    expect((await call("POST", `/pick-tasks/${task.id}/status`, op, { status: "paused" })).statusCode).toBe(409); // not started
    await call("POST", `/pick-tasks/${task.id}/status`, op, { status: "in_progress" });
    expect((await call("POST", `/pick-tasks/${task.id}/status`, op, { status: "paused" })).json().status).toBe("paused");
    expect((await call("POST", `/pick-tasks/${task.id}/assign`, op, { key: "E1", name: "Sam" })).statusCode).toBe(403);
    expect((await call("POST", `/pick-tasks/${task.id}/assign`, sup, { key: "E1", name: "Sam" })).statusCode).toBe(200);
    expect((await call("GET", "/pick-tasks", op)).json().tasks[0]).toMatchObject({ assigneeName: "Sam", status: "paused" });
    expect((await call("POST", `/pick-tasks/${task.id}/confirm`, op, { lineId: "00000000-0000-4000-8000-000000000000", quantity: 1 })).statusCode).toBe(404);
    expect((await call("POST", `/pick-tasks/${task.id}/status`, await as("Viewer"), { status: "in_progress" })).statusCode).toBe(403);
    await call("POST", `/orders/${id}/cancel`, sup);
    expect((await call("GET", "/pick-tasks", op)).json().tasks).toHaveLength(0);
  });
  it("picking the whole order directly completes its task too", async () => {
    const { id } = await allocated();
    await call("POST", `/orders/${id}/pick`, await as("Operator"));
    const t = (await call("GET", "/pick-tasks", await as("Viewer"))).json().tasks[0];
    expect(t.status).toBe("completed");
    expect(t.lines.every((l: { quantity: number; picked: number }) => l.picked === l.quantity)).toBe(true);
  });
});

describe("order changes", () => {
  it("changes quantities, releasing the reservation and the task; refuses once picking has started", async () => {
    const { id, sup, task } = await allocated();
    const lines = (await call("GET", "/orders", sup)).json().orders[0].lines as { id: string }[];
    expect((await ctx.db.query("SELECT coalesce(sum(reserved),0)::int AS n FROM inventory")).rows[0].n).toBe(8);
    expect((await call("POST", `/orders/${id}/lines`, sup, { lines: [{ lineId: lines[0].id, quantity: 3 }] })).json().status).toBe("new");
    expect((await ctx.db.query("SELECT coalesce(sum(reserved),0)::int AS n FROM inventory")).rows[0].n).toBe(0);
    expect((await call("GET", "/pick-tasks", sup)).json().tasks).toHaveLength(0);
    expect((await call("POST", `/orders/${id}/allocate`, sup)).statusCode).toBe(200);
    expect((await ctx.db.query("SELECT coalesce(sum(reserved),0)::int AS n FROM inventory")).rows[0].n).toBe(3);
    const t = (await call("GET", "/pick-tasks", sup)).json().tasks[0];
    await call("POST", `/pick-tasks/${t.id}/confirm`, await as("Operator"), { lineId: t.lines[0].id, quantity: 1 });
    expect((await call("POST", `/orders/${id}/lines`, sup, { lines: [{ lineId: lines[0].id, quantity: 2 }] })).json().error).toBe("picking_started");
    void task;
  });
  it("refuses an empty order and foreign lines; sets priority", async () => {
    const { id, sup } = await allocated();
    const lines = (await call("GET", "/orders", sup)).json().orders[0].lines as { id: string }[];
    expect((await call("POST", `/orders/${id}/lines`, sup, { lines: [{ lineId: lines[0].id, quantity: 0 }] })).json().error).toBe("empty_order");
    expect((await call("POST", `/orders/${id}/lines`, sup, { lines: [{ lineId: "00000000-0000-4000-8000-000000000000", quantity: 1 }] })).statusCode).toBe(404);
    expect((await call("POST", `/orders/${id}/priority`, sup, { priority: "urgent" })).json().priority).toBe("urgent");
    expect((await call("GET", "/orders", sup)).json().orders[0].priority).toBe("urgent");
    expect((await call("POST", `/orders/${id}/priority`, await as("Operator"), { priority: "low" })).statusCode).toBe(403);
  });
});
