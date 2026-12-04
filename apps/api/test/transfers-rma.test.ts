import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches, postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const stock = (qty: number, extra: Record<string, unknown> = {}) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: qty, reason: "Receipt", ...extra } as never));
const as = async (r: "Operator" | "Supervisor" | "Manager" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const post = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
const get = (path: string, cookie: string) => ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie } });

describe("transfer orders", () => {
  const body = (qty: number, number = "TR-1") => ({ number, type: "internal", fromLocationId: ctx.world.locationId, toLocationId: ctx.world.location2Id, reason: "Rebalance", lines: [{ productId: ctx.world.productId, quantity: qty }] });
  it("requested → in transit → completed moves stock through the ledger, earliest expiry first", async () => {
    await stock(5, { lot: "LATE", expiresAt: new Date("2027-12-01") }); await stock(5, { lot: "EARLY", expiresAt: new Date("2027-01-01") });
    const op = await as("Operator");
    const id = (await post("/transfer-orders", op, body(7))).json().id;
    expect((await post(`/transfer-orders/${id}/status`, op, { status: "in_transit" })).statusCode).toBe(200);
    expect((await post(`/transfer-orders/${id}/status`, op, { status: "completed" })).statusCode).toBe(200);
    const { rows } = await ctx.db.query("SELECT l.code, i.lot, i.total FROM inventory i JOIN locations l ON l.id = i.location_id ORDER BY l.code, i.lot");
    expect(rows).toEqual([{ code: "A-01", lot: "EARLY", total: 0 }, { code: "A-01", lot: "LATE", total: 3 }, { code: "B-01", lot: "EARLY", total: 5 }, { code: "B-01", lot: "LATE", total: 2 }]);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
    const list = (await get("/transfer-orders", op)).json().transfers[0];
    expect(list).toMatchObject({ number: "TR-1", status: "completed", fromCode: "A-01", toCode: "B-01", requestedBy: "Test Operator" });
    expect((await post(`/transfer-orders/${id}/status`, op, { status: "cancelled" })).statusCode).toBe(409);
  });
  it("completion fails whole when stock is short, leaving everything unchanged", async () => {
    await stock(3);
    const op = await as("Operator");
    const id = (await post("/transfer-orders", op, body(5))).json().id;
    const r = await post(`/transfer-orders/${id}/status`, op, { status: "completed" });
    expect(r.statusCode).toBe(409);
    expect((await ctx.db.query("SELECT status FROM transfer_orders")).rows[0].status).toBe("requested");
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM ledger")).rows[0].n).toBe(1);
  });
  it("validates locations, duplicates and roles", async () => {
    const op = await as("Operator");
    expect((await post("/transfer-orders", op, { ...body(1), toLocationId: ctx.world.locationId })).statusCode).toBe(422);
    expect((await post("/transfer-orders", op, { ...body(1), toLocationId: "00000000-0000-0000-0000-000000000000" })).statusCode).toBe(404);
    await post("/transfer-orders", op, body(1));
    expect((await post("/transfer-orders", op, body(1))).statusCode).toBe(409);
    expect((await post("/transfer-orders", await as("Viewer"), body(1, "TR-2"))).statusCode).toBe(403);
  });
  it("held stock is not moved", async () => {
    await stock(5);
    await ctx.db.query("UPDATE inventory SET hold = 'quarantine'");
    const op = await as("Operator");
    const id = (await post("/transfer-orders", op, body(2))).json().id;
    expect((await post(`/transfer-orders/${id}/status`, op, { status: "completed" })).statusCode).toBe(409);
  });
});

describe("returns (RMA)", () => {
  const body = { number: "RMA-1", orderNumber: "SO-1", customer: "Acme", reason: "Defective", lines: [{ productId: "", quantity: 4, unitPrice: 9.5 }] };
  const mk = async (op: string) => (await post("/rma", op, { ...body, lines: [{ ...body.lines[0], productId: ctx.world.productId }] })).json().id as string;
  it("request → authorize → receive: restocked units return to stock, scrap does not", async () => {
    const op = await as("Operator");
    const id = await mk(op);
    const rcv = (disposition: string, qty: number) => post(`/rma/${id}/receive`, op, { lines: [{ productId: ctx.world.productId, receivedQty: qty, disposition, locationId: ctx.world.locationId }] });
    expect((await rcv("restock", 4)).statusCode).toBe(409); // not authorized yet
    expect((await post(`/rma/${id}/review`, op, { decision: "authorized" })).statusCode).toBe(200);
    expect((await rcv("restock", 3)).json()).toMatchObject({ status: "closed", restocked: 3 });
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(3);
    expect((await ctx.db.query("SELECT received_qty, disposition FROM rma_lines")).rows[0]).toEqual({ received_qty: 3, disposition: "restock" });
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
    expect((await rcv("restock", 1)).statusCode).toBe(409); // already closed
  });
  it("scrapped units do not change stock; rejected returns cannot be received", async () => {
    const op = await as("Operator");
    const a = await mk(op);
    await post(`/rma/${a}/review`, op, { decision: "authorized" });
    await post(`/rma/${a}/receive`, op, { lines: [{ productId: ctx.world.productId, receivedQty: 4, disposition: "scrap" }] });
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM inventory")).rows[0].n).toBe(0);
    const b = (await post("/rma", op, { ...body, number: "RMA-2", lines: [{ productId: ctx.world.productId, quantity: 1 }] })).json().id;
    await post(`/rma/${b}/review`, op, { decision: "rejected" });
    expect((await post(`/rma/${b}/receive`, op, { lines: [{ productId: ctx.world.productId, receivedQty: 1, disposition: "scrap" }] })).statusCode).toBe(409);
  });
  it("needs a location for restock, covers every line, and respects roles", async () => {
    const op = await as("Operator");
    const id = await mk(op);
    await post(`/rma/${id}/review`, op, { decision: "authorized" });
    expect((await post(`/rma/${id}/receive`, op, { lines: [{ productId: ctx.world.productId, receivedQty: 2, disposition: "restock" }] })).statusCode).toBe(422);
    expect((await post(`/rma/${id}/receive`, op, { lines: [{ productId: "00000000-0000-0000-0000-000000000000", receivedQty: 2, disposition: "scrap" }] })).statusCode).toBe(422);
    expect((await post("/rma", await as("Viewer"), { ...body, number: "RMA-9", lines: [{ productId: ctx.world.productId, quantity: 1 }] })).statusCode).toBe(403);
    expect((await get("/rma", await as("Viewer"))).json().returns).toHaveLength(1);
  });
});
