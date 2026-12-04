import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches } from "../src/services/ledger.js";

const ctx = useApp();
async function setup() {
  const w = ctx.world, op = await login(ctx.app, w.users.Operator.email), headers = { cookie: op.cookie };
  const c = await ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/inbound`, headers, payload: { number: "ASN-1", supplier: "Acme", lines: [{ productId: w.productId, quantity: 100 }] } });
  const id = c.json().id as string;
  const list = await ctx.app.inject({ method: "GET", url: `/sites/${w.siteId}/inbound`, headers });
  const lineId = list.json().inbound[0].lines[0].id as string;
  const receive = (quantity: number, key: string, extra = {}) => ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/inbound/${id}/receive`, headers, payload: { idempotencyKey: key, lines: [{ lineId, locationId: w.locationId, quantity, lot: "L1", ...extra }] } });
  return { w, headers, id, lineId, receive, create: c };
}

describe("inbound", () => {
  it("partial then full receipt updates status, stock and ledger", async () => {
    const s = await setup();
    expect(s.create.statusCode).toBe(201);
    const a = await s.receive(60, "receipt-key-1");
    expect(a.json()).toMatchObject({ status: "receiving", posted: 1 });
    const b = await s.receive(40, "receipt-key-2");
    expect(b.json().status).toBe("received");
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(100);
    expect(await ledgerMismatches(ctx.db, s.w.tenantId)).toEqual([]);
    expect((await s.receive(1, "receipt-key-3")).statusCode).toBe(409);
  });
  it("a retried receipt is not counted twice", async () => {
    const s = await setup();
    await s.receive(50, "receipt-key-1");
    const again = await s.receive(50, "receipt-key-1");
    expect(again.json()).toMatchObject({ posted: 0, replayed: 1 });
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(50);
    expect((await ctx.db.query("SELECT received_qty FROM inbound_lines")).rows[0].received_qty).toBe(50);
  });
  it("refuses receipts beyond the tolerance and rolls everything back", async () => {
    const s = await setup();
    const r = await s.receive(111, "receipt-key-1");
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("over_receipt");
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM ledger")).rows[0].n).toBe(0);
    expect((await s.receive(110, "receipt-key-2")).statusCode).toBe(200);
  });
  it("concurrent receipts of the same ASN never exceed the tolerance", async () => {
    const s = await setup();
    const r = await Promise.all(Array.from({ length: 6 }, (_, i) => s.receive(30, `receipt-key-${i}`)));
    expect(r.filter((x) => x.statusCode === 200)).toHaveLength(3); // 3 x 30 = 90 ok, a 4th (120) exceeds 110
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(90);
    expect(await ledgerMismatches(ctx.db, s.w.tenantId)).toEqual([]);
  });
  it("needs inbound.receive permission and a unique number", async () => {
    const s = await setup();
    const v = await login(ctx.app, s.w.users.Viewer.email);
    const body = { number: "ASN-2", lines: [{ productId: s.w.productId, quantity: 1 }] };
    expect((await ctx.app.inject({ method: "POST", url: `/sites/${s.w.siteId}/inbound`, headers: { cookie: v.cookie }, payload: body })).statusCode).toBe(403);
    const dup = await ctx.app.inject({ method: "POST", url: `/sites/${s.w.siteId}/inbound`, headers: s.headers, payload: { ...body, number: "ASN-1" } });
    expect(dup.statusCode).toBe(409);
  });
});
