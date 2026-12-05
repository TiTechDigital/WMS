import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
async function setup() {
  const w = ctx.world;
  await ctx.db.query("UPDATE products SET unit_cost = 10, unit_price = 20 WHERE id = $1", [w.productId]);
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 100, reason: "Receipt" }));
  const inventoryId = (await ctx.db.query("SELECT id FROM inventory")).rows[0].id as string;
  const ck = async (r: "Operator" | "Manager" | "Admin" | "Supervisor") => (await login(ctx.app, w.users[r].email)).cookie;
  const site = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}${path}`, headers: { cookie }, payload });
  const wfPost = (cookie: string, payload: object) => ctx.app.inject({ method: "POST", url: "/workflows", headers: { cookie }, payload });
  return { w, inventoryId, ck, site, wfPost };
}

describe("workflows", () => {
  it("only an Admin manages them, and a bad one is refused with every problem", async () => {
    const { ck, wfPost } = await setup();
    const good = { name: "Big", event: "adjustment.approve", conditions: [{ field: "value", op: "gte", value: 500 }], action: { type: "require_role", role: "Admin" } };
    expect((await wfPost(await ck("Manager"), good)).statusCode).toBe(403);
    expect((await wfPost(await ck("Admin"), good)).statusCode).toBe(201);
    expect((await wfPost(await ck("Admin"), good)).statusCode).toBe(409); // same name
    const bad = await wfPost(await ck("Admin"), { name: "Bad", event: "order.ship", conditions: [{ field: "nope", op: "eq", value: 1 }], action: { type: "block", message: "" } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().message).toMatch(/not known/);
  });

  it("a large adjustment needs an Admin to approve, a small one still goes through a Manager", async () => {
    const { inventoryId, ck, site, wfPost } = await setup();
    await wfPost(await ck("Admin"), { name: "Large write-offs", event: "adjustment.approve", conditions: [{ field: "value", op: "gte", value: 200 }], action: { type: "require_role", role: "Admin" } });
    const small = (await site("/adjustments", await ck("Operator"), { kind: "adjustment", inventoryId, delta: -5, reason: "Damaged units" })).json().id; // 50
    const large = (await site("/adjustments", await ck("Operator"), { kind: "adjustment", inventoryId, delta: -30, reason: "Water damage" })).json().id; // 300
    expect((await site(`/adjustments/${small}/approve`, await ck("Manager"))).statusCode).toBe(200);
    const refused = await site(`/adjustments/${large}/approve`, await ck("Manager"));
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe("workflow_refused");
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(95); // large one untouched
    expect((await site(`/adjustments/${large}/approve`, await ck("Admin"))).statusCode).toBe(200);
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(65);
  });

  it("a block stops the request outright, and switching the workflow off lifts it", async () => {
    const { inventoryId, ck, site, wfPost } = await setup();
    const id = (await wfPost(await ck("Admin"), { name: "No big requests", event: "adjustment.request", conditions: [{ field: "units", op: "gt", value: 50 }], action: { type: "block", message: "Split requests over 50 units" } })).json().id;
    const r = await site("/adjustments", await ck("Operator"), { kind: "adjustment", inventoryId, delta: -60, reason: "Spillage" });
    expect(r.statusCode).toBe(403);
    expect(r.json().message).toMatch(/Split requests over 50 units/);
    await ctx.app.inject({ method: "PUT", url: `/workflows/${id}`, headers: { cookie: await ck("Admin") }, payload: { name: "No big requests", event: "adjustment.request", active: false, conditions: [], action: { type: "block", message: "x" } } });
    expect((await site("/adjustments", await ck("Operator"), { kind: "adjustment", inventoryId, delta: -60, reason: "Spillage" })).statusCode).toBe(201);
  });

  it("order workflows use the order's size and customer, and flags land in the audit log", async () => {
    const { w, ck, site, wfPost } = await setup();
    await wfPost(await ck("Admin"), { name: "Hold big orders", event: "order.allocate", conditions: [{ field: "value", op: "gt", value: 1000 }], action: { type: "require_role", role: "Manager" } });
    await wfPost(await ck("Admin"), { name: "Watch Acme", event: "order.ship", conditions: [{ field: "customer", op: "contains", value: "acme" }], action: { type: "flag", label: "VIP customer" } });
    const mk = async (number: string, qty: number, customer: string) => (await site("/orders", await ck("Supervisor"), { number, customer, lines: [{ productId: w.productId, quantity: qty }] })).json().id as string;
    const small = await mk("SO-1", 10, "Acme Ltd"); // 200
    const big = await mk("SO-2", 60, "Other"); // 1200
    expect((await site(`/orders/${big}/allocate`, await ck("Supervisor"))).statusCode).toBe(403);
    expect((await site(`/orders/${big}/allocate`, await ck("Manager"))).statusCode).toBe(200);
    expect((await site(`/orders/${small}/allocate`, await ck("Supervisor"))).statusCode).toBe(200);
    await site(`/orders/${small}/pick`, await ck("Operator"));
    expect((await site(`/orders/${small}/ship`, await ck("Operator"))).statusCode).toBe(200);
    const flagged = (await ctx.db.query("SELECT details FROM audit_log WHERE action = 'workflow.flagged'")).rows;
    expect(flagged).toHaveLength(1);
    expect(flagged[0].details.label).toBe("VIP customer");
  });

  it("the test route shows what would happen without doing it", async () => {
    const { ck, wfPost } = await setup();
    await wfPost(await ck("Admin"), { name: "Large", event: "adjustment.approve", conditions: [{ field: "value", op: "gte", value: 200 }], action: { type: "require_role", role: "Admin" } });
    const r = await ctx.app.inject({ method: "POST", url: "/workflows/test", headers: { cookie: await ck("Admin") }, payload: { event: "adjustment.approve", facts: { value: 500 }, role: "Manager" } });
    expect(r.json().refused).toMatch(/Admin or higher/);
    expect(r.json().matched).toEqual(["Large"]);
  });
});
