import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";
import { parseInterchange } from "../src/edi/edifact.js";

const ctx = useApp();
const GTIN = "4006381333931";
const orders = (ref: string, po: string, gtin = GTIN, sender = "5412345000013") => [
  "UNA:+.? '", `UNB+UNOC:3+${sender}:14+4056789000019:14+260301:0830+${ref}'`, "UNH+1+ORDERS:D:96A:UN:EAN008'", `BGM+220+${po}+9'`,
  "DTM+137:20260301:102'", "NAD+BY+5412345000013::9'", "NAD+SU+4056789000019::9'", "NAD+DP+5412345000099::9++Store 7+Via Roma 1+Milano++20100+IT'",
  `LIN+1++${gtin}:EN'`, "QTY+21:4:PCE'", "UNS+S'", "UNT+10+1'", `UNZ+1+${ref}'`,
].join("\n");

async function setup() {
  const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
  await ctx.db.query("UPDATE products SET barcode = $1", [GTIN]);
  const p = await ctx.app.inject({ method: "POST", url: "/edi/partners", headers: { cookie: admin }, payload: { name: "BigRetail", partnerId: "5412345000013", ourId: "4056789000019", siteId: ctx.world.siteId, customer: "BigRetail" } });
  expect(p.statusCode).toBe(201);
  const k = (await ctx.app.inject({ method: "POST", url: "/api-keys", headers: { cookie: admin }, payload: { name: "VAN", scopes: ["edi:read", "edi:write"] } })).json().key as string;
  const post = (text: string, key = k) => ctx.app.inject({ method: "POST", url: "/v1/edi/messages", headers: { authorization: `Bearer ${key}`, "content-type": "application/edifact" }, payload: text });
  return { admin, k, post };
}

describe("EDI", () => {
  it("turns an ORDERS into an order, recognises a resend, and answers a shipment with a DESADV", async () => {
    const { admin, k, post } = await setup();
    await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 10, reason: "Receipt" } as never));
    const r = await post(orders("R1", "PO-9001"));
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ duplicate: false, orders: ["PO-9001"], partner: "BigRetail" });
    const o = (await ctx.db.query("SELECT * FROM orders WHERE number = 'PO-9001'")).rows[0];
    expect(o).toMatchObject({ customer: "BigRetail", status: "new" });
    expect(o.ship_to).toMatchObject({ name: "Store 7", city: "Milano", country: "IT" });
    const again = await post(orders("R1", "PO-9001"));
    expect(again.statusCode).toBe(200);
    expect(again.json().duplicate).toBe(true);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n).toBe(1);

    const sup = (await login(ctx.app, ctx.world.users.Supervisor.email)).cookie;
    const base = `/sites/${ctx.world.siteId}/orders/${o.id}`;
    for (const step of ["allocate", "pick", "ship"]) expect((await ctx.app.inject({ method: "POST", url: `${base}/${step}`, headers: { cookie: sup } })).statusCode).toBe(200);

    const box = (await ctx.app.inject({ method: "GET", url: "/v1/edi/outbox", headers: { authorization: `Bearer ${k}` } })).json().data;
    expect(box).toHaveLength(1);
    expect(box[0]).toMatchObject({ partner: "BigRetail", type: "DESADV", orderNumber: "PO-9001", status: "pending" });
    const ic = parseInterchange(box[0].content);
    expect([ic.sender, ic.recipient]).toEqual(["4056789000019", "5412345000013"]);
    const seg = ic.messages[0].segments;
    expect(seg.find((s) => s.tag === "RFF")!.elements[0]).toEqual(["ON", "PO-9001"]);
    expect(seg.find((s) => s.tag === "LIN")!.elements[2]).toEqual([GTIN, "EN"]);
    expect(seg.find((s) => s.tag === "QTY")!.elements[0]).toEqual(["12", "4", "PCE"]);
    expect((await ctx.app.inject({ method: "POST", url: `/v1/edi/outbox/${box[0].id}/ack`, headers: { authorization: `Bearer ${k}` } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/v1/edi/outbox", headers: { authorization: `Bearer ${k}` } })).json().data).toEqual([]);
    const log = (await ctx.app.inject({ method: "GET", url: "/edi/messages", headers: { cookie: admin } })).json().messages;
    expect(log.map((m: { direction: string; type: string; status: string }) => `${m.direction}:${m.type}:${m.status}`).sort()).toEqual(["in:ORDERS:processed", "out:DESADV:sent"]);
  });

  it("rejects what it cannot process and keeps the evidence", async () => {
    const { admin, post } = await setup();
    const unknownProduct = await post(orders("R2", "PO-2", "9999999999994"));
    expect(unknownProduct.statusCode).toBe(422);
    expect(unknownProduct.json().error).toBe("unknown_product");
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n).toBe(0);
    expect((await post(orders("R3", "PO-3", GTIN, "0000000000000"))).json().error).toBe("unknown_partner");
    expect((await post("UNB+garbage")).json().error).toMatch(/^edi_/);
    expect((await post(orders("R4", "PO-4").replace("UNH+1+ORDERS", "UNH+1+INVOIC"))).json().error).toBe("edi_unsupported");
    const log = (await ctx.app.inject({ method: "GET", url: "/edi/messages", headers: { cookie: admin } })).json().messages;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ status: "error", reference: "R2#1" });
    // sent again after the product exists, the same interchange now goes through
    await ctx.db.query("UPDATE products SET barcode = '9999999999994'");
    expect((await post(orders("R2", "PO-2", "9999999999994"))).statusCode).toBe(201);
  });

  it("does not let the key without edi:write post, and an inactive partner is refused", async () => {
    const { admin, post } = await setup();
    const ro = (await ctx.app.inject({ method: "POST", url: "/api-keys", headers: { cookie: admin }, payload: { name: "ro", scopes: ["edi:read"] } })).json().key;
    expect((await post(orders("R5", "PO-5"), ro)).json().error).toBe("insufficient_scope");
    const id = (await ctx.db.query("SELECT id FROM edi_partners")).rows[0].id;
    await ctx.db.query("UPDATE edi_partners SET active = false WHERE id = $1", [id]);
    expect((await post(orders("R5", "PO-5"))).json().error).toBe("partner_off");
  });

  it("accepts an upload from the settings screen", async () => {
    const { admin } = await setup();
    const r = await ctx.app.inject({ method: "POST", url: "/edi/messages", headers: { cookie: admin }, payload: { text: orders("R6", "PO-6") } });
    expect(r.statusCode).toBe(201);
    expect((await ctx.app.inject({ method: "POST", url: "/edi/messages", headers: { cookie: (await login(ctx.app, ctx.world.users.Operator.email)).cookie }, payload: { text: orders("R7", "PO-7") } })).statusCode).toBe(403);
  });
});
