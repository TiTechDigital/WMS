import { beforeEach, describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { withTx } from "../src/db.js";
import { postMovement } from "../src/services/ledger.js";

const ctx = useApp();
let headers: Record<string, string>;
let connectionId: string;
const connectionsUrl = "/integrations/titecherp/connections";
const url = "/integrations/titecherp/orders";
const payload = {
  number: "TT-1234567890abcdef1234567890abcdef",
  customer: "Example Customer",
  lines: [{ sku: "WIDGET-1", quantity: 3 }],
};

async function pair(cookie: string, siteId = ctx.world.siteId) {
  return ctx.app.inject({ method: "POST", url: connectionsUrl, headers: { cookie },
    payload: { siteId, erpName: "Example ERP", callbackUrl: "https://192.0.2.2/hook" } });
}

beforeEach(async () => {
  const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
  const response = await pair(admin);
  expect(response.statusCode).toBe(201);
  const credentials = response.json();
  connectionId = credentials.id;
  headers = { authorization: `Bearer ${credentials.token}`, "x-titecherp-connection": connectionId };
});

describe("TiTechERP order connector", () => {
  it("authenticates, imports once and rejects changed or unfulfillable requests", async () => {
    expect((await ctx.app.inject({ method: "POST", url, payload })).statusCode).toBe(401);
    const bad = { ...payload, lines: [{ sku: "UNKNOWN", quantity: 3 }] };
    expect((await ctx.app.inject({ method: "POST", url, headers, payload: bad })).statusCode).toBe(422);
    const results = await Promise.all([1, 2].map(() => ctx.app.inject({ method: "POST", url, headers, payload })));
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 201]);
    expect(results[0].json().id).toBe(results[1].json().id);
    expect((await ctx.db.query("SELECT COUNT(*) AS count FROM order_lines")).rows[0].count).toBe(1);
    expect((await ctx.app.inject({
      method: "POST", url, headers, payload: { ...payload, lines: [{ sku: "WIDGET-1", quantity: 4 }] },
    })).statusCode).toBe(409);
    const other = await (await import("./helpers.js")).seedWorld(ctx.db, "other");
    const admin = (await login(ctx.app, other.users.Admin.email, "other")).cookie;
    const foreign = (await pair(admin, other.siteId)).json();
    expect((await ctx.app.inject({ method: "GET", url: `${url}/${payload.number}`, headers: {
      authorization: `Bearer ${foreign.token}`, "x-titecherp-connection": foreign.id,
    } })).statusCode).toBe(404);
  });

  it("says how long picking took, without the pauses, and only when it is known", async () => {
    const w = ctx.world;
    await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 5, reason: "Receipt" }));
    const response = await ctx.app.inject({ method: "POST", url, headers, payload });
    const minutes = async () => (await ctx.app.inject({ method: "GET", url: `${url}/${payload.number}`, headers })).json().pickMinutes;
    expect(await minutes()).toBeNull();
    const admin = { cookie: (await login(ctx.app, w.users.Admin.email)).cookie };
    await ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/orders/${response.json().id}/allocate`, headers: admin });
    const task = (await ctx.app.inject({ method: "GET", url: `/sites/${w.siteId}/pick-tasks`, headers: admin })).json().tasks[0];
    const status = (value: string) => ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/pick-tasks/${task.id}/status`, headers: admin, payload: { status: value } });
    const later = (minutes: number) => ctx.db.query("UPDATE pick_tasks SET active_since = active_since - make_interval(mins => $1)", [minutes]);
    await status("in_progress"); await later(4); await status("paused");
    await later(30); // a pause does not count
    await status("in_progress"); await later(3);
    expect(await minutes()).toBeNull(); // not finished
    for (const line of task.lines) await ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/pick-tasks/${task.id}/confirm`, headers: admin, payload: { lineId: line.id, quantity: line.quantity } });
    expect(await minutes()).toBeCloseTo(7, 0);
    expect((await ctx.db.query("SELECT completed_at IS NOT NULL AS done, active_since FROM pick_tasks")).rows[0]).toEqual({ done: true, active_since: null });
    await ctx.db.query("UPDATE pick_tasks SET worked_seconds = 40000"); // left open overnight
    expect(await minutes()).toBeNull();
  });
  it("limits pairing to site admins and revokes older credentials on rotation", async () => {
    const operator = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
    expect((await pair(operator)).statusCode).toBe(403);
    const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
    const rotate = (await pair(admin)).json();
    expect(rotate.id).toBe(connectionId);
    expect((await ctx.app.inject({ method: "POST", url, headers, payload })).statusCode).toBe(401);
    const list = (await ctx.app.inject({ method: "GET", url: connectionsUrl, headers: { cookie: admin } })).json();
    expect(list.connections[0]).toMatchObject({ id: connectionId, active: true });
    expect(list.connections[0]).not.toHaveProperty("token");
    expect((await ctx.app.inject({ method: "DELETE", url: connectionsUrl + "/" + connectionId,
      headers: { cookie: admin } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "POST", url, payload, headers: {
      authorization: `Bearer ${rotate.token}`, "x-titecherp-connection": rotate.id,
    } })).statusCode).toBe(401);
  });

  it("returns confirmed quantities after they leave stock through the normal workflow", async () => {
    const w = ctx.world;
    await withTx(ctx.db, (tx) => postMovement(tx, {
      tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 5, reason: "Receipt",
    }));
    const response = await ctx.app.inject({ method: "POST", url, headers, payload });
    expect(response.statusCode).toBe(201);
    const status = () => ctx.app.inject({ method: "GET", url: `${url}/${payload.number}`, headers });
    expect((await status()).json()).toMatchObject({ status: "new", shippedLines: null });
    const admin = { cookie: (await login(ctx.app, w.users.Admin.email)).cookie };
    const order = `/sites/${w.siteId}/orders/${response.json().id}`;
    const lineId = (await ctx.db.query("SELECT id FROM order_lines")).rows[0].id;
    expect((await ctx.app.inject({ method: "POST", url: order + "/lines", headers: admin,
      payload: { lines: [{ lineId, quantity: 2 }] } })).statusCode).toBe(409);
    for (const action of ["allocate", "pick", "ship"]) {
      expect((await ctx.app.inject({ method: "POST", url: order + "/" + action, headers: admin })).statusCode).toBe(200);
    }
    expect((await status()).json()).toMatchObject({
      status: "shipped",
      shippedLines: [{ sku: "WIDGET-1", quantity: 3 }],
      pickMinutes: null, // picked with one tap: no time was measured
    });
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(2);
    const delivery = (await ctx.db.query("SELECT payload FROM automation_deliveries")).rows[0];
    expect(delivery.payload).toMatchObject({ event: "order.shipped", order: payload.number, connectionId });
    const catalog = await ctx.app.inject({ method: "POST", url: "/integrations/titecherp/catalog", headers,
      payload: { items: [{ sku: "WIDGET-1", name: "Widget from ERP", uom: "EA" }] } });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().stock).toEqual([{ sku: "WIDGET-1", uom: "EA", onHand: 2, reserved: 0, available: 2 }]);
  });

  describe("goods in and returns", () => {
    const receipts = "/integrations/titecherp/receipts";
    const receipt = { number: "TR-1234567890abcdef1234567890abcdef", supplier: "Supplier", poNumber: "PO-1", lines: [{ sku: "WIDGET-1", quantity: 7 }] };
    const stock = async () => Number((await ctx.db.query("SELECT coalesce(sum(total),0) AS n FROM inventory")).rows[0].n);

    it("receives a purchase receipt once, however often it is sent", async () => {
      expect((await ctx.app.inject({ method: "POST", url: receipts, payload: receipt })).statusCode).toBe(401);
      const first = await ctx.app.inject({ method: "POST", url: receipts, headers, payload: receipt });
      expect(first.statusCode).toBe(201);
      expect(await stock()).toBe(7);
      const again = await ctx.app.inject({ method: "POST", url: receipts, headers, payload: receipt });
      expect(again.statusCode).toBe(200);
      expect(again.json().id).toBe(first.json().id);
      expect(await stock()).toBe(7);
      const order = (await ctx.db.query("SELECT status, supplier, po_number FROM inbound_orders")).rows[0];
      expect(order).toEqual({ status: "received", supplier: "Supplier", po_number: "PO-1" });
      expect((await ctx.db.query("SELECT received_qty, expected_qty FROM inbound_lines")).rows[0]).toEqual({ received_qty: 7, expected_qty: 7 });
      expect((await ctx.app.inject({ method: "POST", url: receipts, headers,
        payload: { ...receipt, lines: [{ sku: "WIDGET-1", quantity: 8 }] } })).statusCode).toBe(409);
      expect(await stock()).toBe(7);
    });

    it("refuses unknown SKUs without changing stock, and never receives into a dock door", async () => {
      const bad = await ctx.app.inject({ method: "POST", url: receipts, headers,
        payload: { ...receipt, lines: [{ sku: "NOPE", quantity: 1 }] } });
      expect(bad.statusCode).toBe(422);
      expect(await stock()).toBe(0);
      expect((await ctx.db.query("SELECT count(*)::int AS n FROM inbound_orders")).rows[0].n).toBe(0);
      await ctx.db.query("UPDATE locations SET type = 'dock' WHERE id = $1", [ctx.world.locationId]);
      expect((await ctx.app.inject({ method: "POST", url: receipts, headers, payload: receipt })).statusCode).toBe(201);
      expect((await ctx.db.query("SELECT l.type FROM inventory i JOIN locations l ON l.id = i.location_id")).rows[0].type).not.toBe("dock");
    });

    it("tells the ERP when goods of one of its orders come back", async () => {
      const w = ctx.world;
      await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 5, reason: "Receipt" }));
      expect((await ctx.app.inject({ method: "POST", url, headers, payload })).statusCode).toBe(201);
      const admin = { cookie: (await login(ctx.app, w.users.Admin.email)).cookie };
      const back = await ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/returns`, headers: admin,
        payload: { productId: w.productId, locationId: w.locationId, quantity: 1, disposition: "damaged", orderNumber: payload.number, idempotencyKey: "return-key-0001" } });
      expect(back.statusCode).toBe(201);
      const sent = (await ctx.db.query("SELECT payload FROM automation_deliveries WHERE event = 'order.returned'")).rows;
      expect(sent).toHaveLength(1);
      expect(sent[0].payload).toMatchObject({ order: payload.number, sku: "WIDGET-1", quantity: 1, disposition: "damaged", returnId: "return-key-0001", connectionId });
      // A return for an ordinary Stokka order is nobody else's business.
      await ctx.app.inject({ method: "POST", url: `/sites/${w.siteId}/returns`, headers: admin,
        payload: { productId: w.productId, locationId: w.locationId, quantity: 1, disposition: "restock", orderNumber: "SO-LOCAL", idempotencyKey: "return-key-0002" } });
      expect((await ctx.db.query("SELECT count(*)::int AS n FROM automation_deliveries WHERE event = 'order.returned'")).rows[0].n).toBe(1);
    });
  });

  describe("one-click pairing", () => {
    const erp = "https://192.0.2.2";
    const approve = (cookie: string, over: Record<string, unknown> = {}) => ctx.app.inject({
      method: "POST", url: "/integrations/titecherp/pairings", headers: { cookie },
      payload: {
        siteId: ctx.world.siteId, erpName: "Paired ERP", state: "state-1234567890abcdef",
        returnUrl: erp + "/api/method/erpnext.erpnext_integrations.stokka.finish_pairing",
        callbackUrl: erp + "/api/method/erpnext.erpnext_integrations.stokka.shipment_webhook", ...over,
      },
    });
    const redeem = (code: string, origin = erp) => ctx.app.inject({
      method: "POST", url: "/integrations/titecherp/pair/redeem", payload: { code, callback_origin: origin },
    });

    it("hands credentials to the ERP once, and they work", async () => {
      const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
      const approved = await approve(admin);
      expect(approved.statusCode).toBe(201);
      const back = new URL(approved.json().redirectUrl);
      expect(back.origin).toBe(erp);
      expect(back.searchParams.get("state")).toBe("state-1234567890abcdef");
      const code = back.searchParams.get("code")!;
      const redeemed = await redeem(code);
      expect(redeemed.statusCode).toBe(200);
      const { connectionId, token, webhookSecret } = redeemed.json();
      expect(webhookSecret).toBeTruthy();
      const ok = await ctx.app.inject({ method: "GET", url: "/integrations/titecherp/orders/TT-00000000000000000000000000000000",
        headers: { authorization: `Bearer ${token}`, "x-titecherp-connection": connectionId } });
      expect(ok.statusCode).toBe(404); // authenticated, the order simply does not exist
      expect((await redeem(code)).statusCode).toBe(401); // single use
      const stored = (await ctx.db.query("SELECT code_hash FROM titecherp_pairings")).rows[0].code_hash;
      expect(stored).not.toContain(code);
    });

    it("refuses wrong origins, expired codes, odd addresses and non-admins", async () => {
      const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
      const code = new URL((await approve(admin)).json().redirectUrl).searchParams.get("code")!;
      expect((await redeem(code, "https://evil.example")).statusCode).toBe(401);
      expect((await redeem(code)).statusCode).toBe(401); // burned by the failed attempt
      const late = new URL((await approve(admin)).json().redirectUrl).searchParams.get("code")!;
      await ctx.db.query("UPDATE titecherp_pairings SET expires_at = now() - interval '1 second'");
      expect((await redeem(late)).statusCode).toBe(401);
      expect((await redeem("A".repeat(43))).statusCode).toBe(401);
      expect((await approve(admin, { returnUrl: "https://192.0.2.9/other" })).statusCode).toBe(422);
      expect((await approve(admin, { returnUrl: "http://192.0.2.2/api/method/erpnext.erpnext_integrations.stokka.finish_pairing" })).statusCode).toBe(422);
      expect((await approve(admin, { callbackUrl: "https://192.0.9.9/api/method/erpnext.erpnext_integrations.stokka.shipment_webhook" })).statusCode).toBe(422);
      const operator = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
      expect((await approve(operator)).statusCode).toBe(403);
    });
  });
  describe("counter sales", () => {
    const sales = "/integrations/titecherp/counter-sales";
    const sale = { number: "TP-1234567890abcdef1234567890abcdef", lines: [{ sku: "WIDGET-1", quantity: 3 }] };
    const total = async () => Number((await ctx.db.query("SELECT coalesce(sum(total),0) AS n FROM inventory")).rows[0].n);
    const stockIn = (locationId: string, delta: number, lot = "", expiresAt?: Date) => withTx(ctx.db, (tx) => postMovement(tx, {
      tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId, delta, reason: "Receipt", lot, expiresAt: expiresAt ?? null,
    }));

    it("books a till sale once, however often it is sent, and refuses a changed one", async () => {
      await stockIn(ctx.world.locationId, 10);
      expect((await ctx.app.inject({ method: "POST", url: sales, payload: sale })).statusCode).toBe(401);
      const first = await ctx.app.inject({ method: "POST", url: sales, headers, payload: sale });
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ number: sale.number, status: "booked", lines: [{ sku: "WIDGET-1", requested: 3, applied: 3 }], shortfall: [] });
      expect(await total()).toBe(7);
      const again = await ctx.app.inject({ method: "POST", url: sales, headers, payload: sale });
      expect(again.statusCode).toBe(200);
      expect(again.json()).toEqual(first.json());
      expect(await total()).toBe(7);
      expect((await ctx.app.inject({ method: "POST", url: sales, headers, payload: { ...sale, lines: [{ sku: "WIDGET-1", quantity: 4 }] } })).statusCode).toBe(409);
      expect((await ctx.app.inject({ method: "POST", url: sales, headers, payload: { ...sale, lines: [...sale.lines, { sku: "WIDGET-2", quantity: 1 }] } })).statusCode).toBe(409);
      expect(await total()).toBe(7);
      const { ledgerMismatches } = await import("../src/services/ledger.js");
      expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
      expect((await ctx.db.query("SELECT reason, ref, delta FROM ledger WHERE reason = 'Counter sale'")).rows).toEqual([{ reason: "Counter sale", ref: sale.number, delta: -3 }]);
    });

    it("never takes units reserved for orders and reports what is missing", async () => {
      await stockIn(ctx.world.locationId, 5);
      await ctx.db.query("UPDATE inventory SET reserved = 3 WHERE location_id = $1", [ctx.world.locationId]);
      const res = await ctx.app.inject({ method: "POST", url: sales, headers, payload: sale });
      expect(res.statusCode).toBe(201);
      expect(res.json().lines).toEqual([{ sku: "WIDGET-1", requested: 3, applied: 2 }]);
      expect(res.json().shortfall).toEqual([{ sku: "WIDGET-1", missing: 1 }]);
      expect(await total()).toBe(3);
      expect((await ctx.db.query("SELECT reserved FROM inventory")).rows[0].reserved).toBe(3);
      const again = await ctx.app.inject({ method: "POST", url: sales, headers, payload: sale });
      expect(again.statusCode).toBe(200);
      expect(again.json().shortfall).toEqual([{ sku: "WIDGET-1", missing: 1 }]);
      expect(await total()).toBe(3);
    });

    it("reports a full shortfall when there is no free stock, without failing", async () => {
      const res = await ctx.app.inject({ method: "POST", url: sales, headers, payload: sale });
      expect(res.statusCode).toBe(201);
      expect(res.json().shortfall).toEqual([{ sku: "WIDGET-1", missing: 3 }]);
      expect(await total()).toBe(0);
    });

    it("takes the earliest expiry first, across locations, and skips held stock", async () => {
      await stockIn(ctx.world.locationId, 2, "LATE", new Date("2030-01-01T00:00:00Z"));
      await stockIn(ctx.world.location2Id, 2, "SOON", new Date("2026-06-01T00:00:00Z"));
      await stockIn(ctx.world.location2Id, 9, "BAD");
      await ctx.db.query("UPDATE inventory SET hold = 'damaged' WHERE lot = 'BAD'");
      const res = await ctx.app.inject({ method: "POST", url: sales, headers, payload: { ...sale, lines: [{ sku: "WIDGET-1", quantity: 3 }] } });
      expect(res.json().shortfall).toEqual([]);
      const lots = (await ctx.db.query("SELECT lot, total FROM inventory ORDER BY lot")).rows;
      expect(lots).toEqual([{ lot: "BAD", total: 9 }, { lot: "LATE", total: 1 }, { lot: "SOON", total: 0 }]);
    });

    it("refuses unknown SKUs without changing anything, and unknown or malformed numbers", async () => {
      await stockIn(ctx.world.locationId, 5);
      const bad = await ctx.app.inject({ method: "POST", url: sales, headers, payload: { ...sale, lines: [{ sku: "WIDGET-1", quantity: 1 }, { sku: "NOPE", quantity: 1 }] } });
      expect(bad.statusCode).toBe(422);
      expect(await total()).toBe(5);
      expect((await ctx.db.query("SELECT count(*)::int AS n FROM ledger WHERE reason = 'Counter sale'")).rows[0].n).toBe(0);
      for (const payload of [{ ...sale, number: "TT-1234567890abcdef1234567890abcdef" }, { ...sale, lines: [] }, { ...sale, lines: [{ sku: "WIDGET-1", quantity: 0 }] }, { ...sale, extra: 1 }]) {
        expect((await ctx.app.inject({ method: "POST", url: sales, headers, payload })).statusCode).toBe(400);
      }
    });

    it("books once when the same sale arrives twice at the same moment", async () => {
      await stockIn(ctx.world.locationId, 10);
      const results = await Promise.all([1, 2, 3].map(() => ctx.app.inject({ method: "POST", url: sales, headers, payload: sale })));
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 201]);
      expect(await total()).toBe(7);
    });

    it("does not let one connection see or replay another tenant's sale number", async () => {
      await stockIn(ctx.world.locationId, 10);
      expect((await ctx.app.inject({ method: "POST", url: sales, headers, payload: sale })).statusCode).toBe(201);
      const other = await (await import("./helpers.js")).seedWorld(ctx.db, "other");
      const admin = (await login(ctx.app, other.users.Admin.email, "other")).cookie;
      const foreign = (await pair(admin, other.siteId)).json();
      const res = await ctx.app.inject({ method: "POST", url: sales, headers: { authorization: `Bearer ${foreign.token}`, "x-titecherp-connection": foreign.id }, payload: sale });
      expect(res.statusCode).toBe(201);
      expect(res.json().shortfall).toEqual([{ sku: "WIDGET-1", missing: 3 }]);
      expect(await total()).toBe(7);
    });
  });
});
