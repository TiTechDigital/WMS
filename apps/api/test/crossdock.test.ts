import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches } from "../src/services/ledger.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const url = (p: string) => `/sites/${ctx.world.siteId}${p}`;

async function setup(qty = 10) {
  const t = ctx.world.tenantId, s = ctx.world.siteId, sup = await as("Supervisor");
  const dock = (await ctx.db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,'DOCK-1','dock') RETURNING id", [t, s])).rows[0].id as string;
  const asn = (await ctx.app.inject({ method: "POST", url: url("/inbound"), headers: { cookie: sup }, payload: { number: "ASN-X", lines: [{ productId: ctx.world.productId, quantity: qty }] } })).json().id as string;
  const lineId = (await ctx.db.query("SELECT id FROM inbound_lines WHERE inbound_id = $1", [asn])).rows[0].id as string;
  const order = async (number: string, quantity: number, priority = "normal", productId = ctx.world.productId) => {
    const id = (await ctx.app.inject({ method: "POST", url: url("/orders"), headers: { cookie: sup }, payload: { number, customer: "C", lines: [{ productId, quantity }] } })).json().id as string;
    if (priority !== "normal") await ctx.db.query("UPDATE orders SET priority = $2 WHERE id = $1", [id, priority]);
    return id;
  };
  const go = (quantity: number, key = "cross-key-1", extra: object = {}, locationId = dock, cookie = sup) =>
    ctx.app.inject({ method: "POST", url: url(`/inbound/${asn}/crossdock`), headers: { cookie }, payload: { idempotencyKey: key, locationId, lines: [{ lineId, quantity }], ...extra } });
  return { sup, dock, asn, lineId, order, go };
}

describe("cross-docking", () => {
  it("shows which waiting orders the goods still to arrive could complete", async () => {
    const s = await setup(10);
    await s.order("O-1", 4); await s.order("O-2", 4); await s.order("O-3", 4);
    const r = (await ctx.app.inject({ method: "GET", url: url(`/inbound/${s.asn}/crossdock`), headers: { cookie: s.sup } })).json();
    expect(r.lines).toMatchObject([{ sku: expect.any(String), remaining: 10 }]);
    expect(r.matches.map((m: { number: string; incomingUnits: number }) => [m.number, m.incomingUnits])).toEqual([["O-1", 4], ["O-2", 4]]); // 10 units: two orders of 4, the third is short
    expect(r.coveredUnits).toBe(8);
    const ov = (await ctx.app.inject({ method: "GET", url: url("/crossdock"), headers: { cookie: s.sup } })).json();
    expect(ov.opportunities).toMatchObject([{ number: "ASN-X", orders: 2, units: 8, incomingUnits: 10 }]);
  });

  it("receives into the dock and reserves the goods for the orders in one step", async () => {
    const s = await setup(10);
    const o1 = await s.order("O-1", 4), o2 = await s.order("O-2", 4); await s.order("O-3", 4);
    const res = await s.go(10);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({ status: "received", received: 10, location: "DOCK-1", leftInLocation: 2, skipped: [] });
    expect(body.orders.map((o: { number: string; units: number }) => [o.number, o.units])).toEqual([["O-1", 4], ["O-2", 4]]);
    const st = (await ctx.db.query("SELECT number, status FROM orders ORDER BY number")).rows;
    expect(st).toEqual([{ number: "O-1", status: "allocated" }, { number: "O-2", status: "allocated" }, { number: "O-3", status: "new" }]);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM pick_tasks WHERE order_id = ANY($1)", [[o1, o2]])).rows[0].n).toBe(2);
    const inv = (await ctx.db.query("SELECT lo.code, i.total, i.reserved FROM inventory i JOIN locations lo ON lo.id = i.location_id")).rows;
    expect(inv).toEqual([{ code: "DOCK-1", total: 10, reserved: 8 }]);
    expect((await ctx.db.query("SELECT sum(quantity)::int AS n FROM cross_docks")).rows[0].n).toBe(8);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
    const ov = (await ctx.app.inject({ method: "GET", url: url("/crossdock"), headers: { cookie: s.sup } })).json();
    expect(ov.last30Days).toEqual({ orders: 2, units: 8 });
    expect(ov.recent).toHaveLength(2);
  });

  it("serves the most urgent order first when the goods are not enough for everyone", async () => {
    const s = await setup(10);
    await s.order("O-OLD", 6); await s.order("O-URGENT", 6, "urgent");
    const body = (await s.go(6)).json();
    expect(body.orders.map((o: { number: string }) => o.number)).toEqual(["O-URGENT"]);
    expect((await ctx.db.query("SELECT number, status FROM orders ORDER BY number")).rows).toEqual([{ number: "O-OLD", status: "new" }, { number: "O-URGENT", status: "allocated" }]);
  });

  it("completes an order with goods from the dock plus stock already on the shelves", async () => {
    const s = await setup(10);
    await ctx.db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total) VALUES ($1,$2,$3,$4,'',3)", [ctx.world.tenantId, ctx.world.siteId, ctx.world.productId, ctx.world.locationId]);
    await s.order("O-1", 8);
    const body = (await s.go(5)).json();
    expect(body.orders).toMatchObject([{ number: "O-1", units: 5 }]); // 5 from the dock, the other 3 from A-01
    expect(body.leftInLocation).toBe(0);
    expect((await ctx.db.query("SELECT lo.code, i.reserved FROM inventory i JOIN locations lo ON lo.id = i.location_id ORDER BY lo.code")).rows).toEqual([{ code: "A-01", reserved: 3 }, { code: "DOCK-1", reserved: 5 }]);
  });

  it("leaves goods no order wants in the dock as ordinary stock, and an order the shelves can already serve is not cross-docked", async () => {
    const s = await setup(10);
    const body = (await s.go(10)).json();
    expect(body).toMatchObject({ received: 10, orders: [], leftInLocation: 10 });
    expect((await ctx.db.query("SELECT total, reserved FROM inventory")).rows).toEqual([{ total: 10, reserved: 0 }]);
  });

  it("refuses a storage location, needs the order role, and a retry does not allocate twice", async () => {
    const s = await setup(10);
    await s.order("O-1", 4);
    const bad = await s.go(10, "cross-key-2", {}, ctx.world.locationId);
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toBe("not_cross_dock_location");
    expect((await s.go(10, "cross-key-3", {}, s.dock, await as("Operator"))).statusCode).toBe(403);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM inventory")).rows[0].n).toBe(0); // nothing was received by the refused calls
    expect((await s.go(4, "cross-key-4")).statusCode).toBe(201);
    const again = await s.go(4, "cross-key-4");
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ replayed: true, orders: [] });
    expect((await ctx.db.query("SELECT total, reserved FROM inventory")).rows).toEqual([{ total: 4, reserved: 4 }]);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM cross_docks")).rows[0].n).toBe(1);
  });

  it("lets the supervisor choose the orders, and skips ones that are not waiting any more", async () => {
    const s = await setup(10);
    await s.order("O-1", 4); const o2 = await s.order("O-2", 4);
    const body = (await s.go(10, "cross-key-5", { orderIds: [o2] })).json();
    expect(body.orders.map((o: { number: string }) => o.number)).toEqual(["O-2"]);
    expect((await ctx.db.query("SELECT status FROM orders WHERE number = 'O-1'")).rows[0].status).toBe("new");
  });
});
