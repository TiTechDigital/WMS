import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Manager" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = (method: "GET" | "POST" | "PUT", url: string, cookie: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });
const today = () => new Date().toISOString().slice(0, 10);

async function shipped(number: string, customer: string, qty = 4) {
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 50, reason: "Receipt" }));
  const sup = await as("Supervisor");
  const base = `/sites/${ctx.world.siteId}`;
  const id = (await call("POST", `${base}/orders`, sup, { number, customer, lines: [{ productId: ctx.world.productId, quantity: qty }] })).json().id as string;
  await call("POST", `${base}/orders/${id}/allocate`, sup); await call("POST", `${base}/orders/${id}/pick`, sup); await call("POST", `${base}/orders/${id}/ship`, sup);
  return id;
}

describe("billing", () => {
  it("issues an invoice from shipped orders using the rate card, once per order", async () => {
    const orderId = await shipped("SO-1", "Acme Retail", 4);
    await shipped("SO-2", "Acme Retail", 6); await shipped("SO-3", "Other Co", 1);
    // Shipment estimates must never contribute to customer invoices.
    await ctx.db.query(
      "INSERT INTO shipments(tenant_id, site_id, number, order_id, carrier, service, cost) VALUES ($1,$2,'SHIP-1',$3,'Carrier','Ground',500)",
      [ctx.world.tenantId, ctx.world.siteId, orderId],
    );
    const mgr = await as("Manager");
    await call("PUT", "/billing/rate-card", mgr, { perPickLine: 1, perUnit: 0.5, perCarton: 2, freightMarkupPct: 0, taxPct: 10, minimumCharge: 0 });
    const r = await call("POST", "/invoices", mgr, { customer: "Acme Retail", from: today(), to: today() });
    expect(r.statusCode).toBe(201);
    // 2 lines x 1 + 10 units x 0.5 + 2 cartons (minimum 1 each) x 2 = 11; tax 10% = 1.1
    expect(r.json()).toMatchObject({ number: "INV-10001", total: 12.1 });
    const list = (await call("GET", "/invoices", mgr)).json().invoices;
    expect(list[0]).toMatchObject({ number: "INV-10001", customer: "Acme Retail", status: "issued", subtotal: 11, tax: 1.1, orderNumbers: ["SO-1", "SO-2"] });
    expect((await call("POST", "/invoices", mgr, { customer: "Acme Retail", from: today(), to: today() })).json().error).toBe("nothing_to_bill");
  });
  it("voiding frees the orders to be billed again; paid and void are final", async () => {
    await shipped("SO-1", "Acme Retail");
    const mgr = await as("Manager");
    const id = (await call("POST", "/invoices", mgr, { customer: "Acme Retail", from: today(), to: today() })).json().id;
    expect((await call("POST", `/invoices/${id}/status`, mgr, { status: "void" })).statusCode).toBe(200);
    expect((await call("POST", `/invoices/${id}/status`, mgr, { status: "paid" })).statusCode).toBe(409);
    const again = await call("POST", "/invoices", mgr, { customer: "Acme Retail", from: today(), to: today() });
    expect(again.statusCode).toBe(201);
    expect((await call("POST", `/invoices/${again.json().id}/status`, mgr, { status: "paid" })).statusCode).toBe(200);
    expect((await call("POST", `/invoices/${again.json().id}/status`, mgr, { status: "void" })).statusCode).toBe(409);
  });
  it("two simultaneous requests bill each order only once", async () => {
    await shipped("SO-1", "Acme Retail");
    const mgr = await as("Manager");
    const r = await Promise.all([1, 2, 3].map(() => call("POST", "/invoices", mgr, { customer: "Acme Retail", from: today(), to: today() })));
    expect(r.filter((x) => x.statusCode === 201)).toHaveLength(1);
  });
  it("validates the rate card and the period, and needs the Manager role", async () => {
    const mgr = await as("Manager");
    expect((await call("PUT", "/billing/rate-card", mgr, { perPickLine: -1, perUnit: 0, perCarton: 0, freightMarkupPct: 0, taxPct: 0, minimumCharge: 0 })).statusCode).toBe(422);
    expect((await call("POST", "/invoices", mgr, { customer: "X", from: "2026-02-02", to: "2026-02-01" })).json().error).toBe("invalid_period");
    expect((await call("PUT", "/billing/rate-card", await as("Supervisor"), { perPickLine: 1, perUnit: 1, perCarton: 1, freightMarkupPct: 1, taxPct: 1, minimumCharge: 1 })).statusCode).toBe(403);
    expect((await call("GET", "/invoices", await as("Operator"))).statusCode).toBe(403);
    expect((await call("GET", "/billing/rate-card", await as("Viewer"))).json().rateCard.perUnit).toBe(0.12);
  });
});
