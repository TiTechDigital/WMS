import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const post = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
async function order(qty = 6) {
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 20, reason: "Receipt" }));
  const sup = await as("Supervisor");
  const id = (await post("/orders", sup, { number: "SO-1", customer: "C", lines: [{ productId: ctx.world.productId, quantity: qty }] })).json().id as string;
  await post(`/orders/${id}/allocate`, sup);
  return { id, sup };
}
const label = (orderId: string, over: Record<string, unknown> = {}) => ({
  number: "SHP-1", orderId, carrier: "UPS", service: "Ground", cost: 12.5, transitDays: 3,
  cartons: [{ cartonCode: "BX-M", weightKg: 2.4, tracking: "1Z999AA10000000001", items: [{ productId: ctx.world.productId, quantity: 6 }] }], ...over,
});

describe("shipments", () => {
  it("records labels for an allocated order and lists them with cartons and items", async () => {
    const { id } = await order();
    const op = await as("Operator");
    expect((await post("/shipments", op, label(id))).statusCode).toBe(201);
    const s = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/shipments`, headers: { cookie: await as("Viewer") } })).json().shipments[0];
    expect(s).toMatchObject({ number: "SHP-1", orderNumber: "SO-1", carrier: "UPS", cost: 12.5, status: "labelled", createdBy: "Test Operator" });
    expect(s.cartons[0]).toMatchObject({ seq: 1, tracking: "1Z999AA10000000001", weightKg: 2.4 });
    expect(s.cartons[0].items[0].quantity).toBe(6);
  });
  it("allows one live set of labels per order; voiding frees it, but not after shipping", async () => {
    const { id, sup } = await order();
    const op = await as("Operator");
    const sid = (await post("/shipments", op, label(id))).json().id;
    expect((await post("/shipments", op, label(id, { number: "SHP-2", cartons: [{ cartonCode: "B", weightKg: 1, tracking: "1Z999AA10000000002", items: [{ productId: ctx.world.productId, quantity: 1 }] }] }))).statusCode).toBe(409);
    expect((await post(`/shipments/${sid}/void`, op)).json().status).toBe("voided");
    expect((await post(`/shipments/${sid}/void`, op)).statusCode).toBe(409);
    const again = await post("/shipments", op, label(id, { number: "SHP-2", cartons: [{ cartonCode: "B", weightKg: 1, tracking: "1Z999AA10000000002", items: [{ productId: ctx.world.productId, quantity: 6 }] }] }));
    expect(again.statusCode).toBe(201);
    await post(`/orders/${id}/pick`, op); await post(`/orders/${id}/ship`, op);
    expect((await post(`/shipments/${again.json().id}/void`, op)).statusCode).toBe(409);
    void sup;
  });
  it("refuses packing more than ordered, products not on the order, bad states, duplicate tracking and wrong roles", async () => {
    const { id } = await order();
    const op = await as("Operator");
    const c = (quantity: number, productId = ctx.world.productId, tracking = "1Z999AA10000000001") => ({ cartons: [{ cartonCode: "X", weightKg: 1, tracking, items: [{ productId, quantity }] }] });
    expect((await post("/shipments", op, label(id, c(7)))).json().error).toBe("over_packed");
    expect((await post("/shipments", op, label(id, c(1, "00000000-0000-0000-0000-000000000000")))).json().error).toBe("item_not_on_order");
    expect((await post("/shipments", await as("Viewer"), label(id))).statusCode).toBe(403);
    await post("/shipments", op, label(id));
    await post(`/shipments/${(await ctx.db.query("SELECT id FROM shipments")).rows[0].id}/void`, op);
    expect((await post("/shipments", op, label(id, { number: "SHP-3" }))).json().error).toBe("duplicate_tracking");
    await post(`/orders/${id}/cancel`, await as("Supervisor"));
    expect((await post("/shipments", op, label(id, { number: "SHP-4", ...c(1, ctx.world.productId, "1Z999AA10000000009") }))).statusCode).toBe(409);
  });
});
