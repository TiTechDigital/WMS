import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { runAsTenant, withTx } from "../src/db.js";
import { buildAs2, buildMdn, generateIdentity, readAs2, readMdn } from "../src/edi/as2.js";
import { buildInvoic, buildContrl, parseInterchange, readContrl, readRecadv } from "../src/edi/edifact.js";
import { connectSftp } from "../src/edi/sftp.js";
import { decodeEdi, deliverPartner, pollPartner, runEdiTransports } from "../src/services/edi-transport.js";
import { queueInvoic } from "../src/services/edi.js";
import { hitShared } from "../src/rate-limit-shared.js";
import { startSftp } from "./helpers-sftp.js";

const ctx = useApp();
const CASE = "5400000000017", UNIT = "4006381333931";
const orders = (ref: string, po: string, lineGtin = UNIT, qty = 4) => [
  "UNA:+.? '", `UNB+UNOC:3+5412345000013:14+4056789000019:14+260301:0830+${ref}'`, "UNH+1+ORDERS:D:96A:UN:EAN008'", `BGM+220+${po}+9'`,
  "DTM+137:20260301:102'", "NAD+BY+5412345000013::9'", "NAD+SU+4056789000019::9'", "NAD+DP+5412345000099::9++Store 7+Via Roma 1+Milano++20100+IT'",
  `LIN+1++${lineGtin}:EN'`, "PIA+1+ART-77:BP'", `QTY+21:${qty}:PCE'`, "UNS+S'", "UNT+11+1'", `UNZ+1+${ref}'`,
].join("\n");
const stock = (qty: number) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: qty, reason: "Receipt" } as never));
const partnerRow = async () => (await ctx.db.query("SELECT * FROM edi_partners")).rows[0];
const admin = async () => (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
async function addPartner(body: Record<string, unknown> = {}) {
  const r = await ctx.app.inject({ method: "POST", url: "/edi/partners", headers: { cookie: await admin() }, payload: { name: "BigRetail", partnerId: "5412345000013", ourId: "4056789000019", siteId: ctx.world.siteId, customer: "BigRetail", ...body } });
  expect(r.statusCode, r.body).toBe(201);
  await ctx.db.query("UPDATE products SET barcode = $1", [UNIT]);
  return r.json().id as string;
}
const shipAll = async (orderNumber: string) => {
  const sup = (await login(ctx.app, ctx.world.users.Supervisor.email)).cookie;
  const id = (await ctx.db.query("SELECT id FROM orders WHERE number = $1", [orderNumber])).rows[0].id;
  for (const step of ["allocate", "pick", "ship"]) expect((await ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/orders/${id}/${step}`, headers: { cookie: sup } })).statusCode).toBe(200);
};
const outbox = async (type?: string) => (await ctx.db.query("SELECT * FROM edi_messages WHERE direction = 'out' AND ($1::text IS NULL OR message_type = $1) ORDER BY created_at", [type ?? null])).rows;

describe("EDI product cross-references", () => {
  it("maps a case GTIN to units, and the despatch advice goes back in cases with the partner's own codes", async () => {
    const pid = await addPartner({ profile: { echoBuyerSku: true } });
    const cookie = await admin();
    expect((await ctx.app.inject({ method: "POST", url: "/edi/xrefs", headers: { cookie }, payload: { partnerId: pid, kind: "gtin", code: CASE, sku: "WIDGET-1", unitsPer: 12 } })).statusCode).toBe(201);
    expect((await ctx.app.inject({ method: "POST", url: "/edi/xrefs", headers: { cookie }, payload: { partnerId: pid, kind: "gtin", code: CASE, sku: "WIDGET-1", unitsPer: 6 } })).statusCode).toBe(409);
    await stock(100);
    const { ediInboundHandler } = await import("../src/services/edi.js");
    await ediInboundHandler(ctx.db, ctx.world.tenantId, orders("R1", "PO-CASE", CASE, 3), "test");
    expect((await ctx.db.query("SELECT quantity FROM order_lines")).rows[0].quantity).toBe(36);
    await shipAll("PO-CASE");
    const [d] = await outbox("DESADV");
    const seg = parseInterchange(d.raw).messages[0].segments;
    expect(seg.find((s) => s.tag === "LIN")!.elements[2]).toEqual([CASE, "EN"]);
    expect(seg.find((s) => s.tag === "QTY")!.elements[0]).toEqual(["12", "3", "PCE"]);
    expect(seg.filter((s) => s.tag === "PIA").map((s) => s.elements[1])).toContainEqual(["ART-77", "BP"]);
    // a buyer article number alone also finds the product
    await ctx.app.inject({ method: "POST", url: "/edi/xrefs", headers: { cookie }, payload: { partnerId: pid, kind: "buyer_sku", code: "ART-77", sku: "WIDGET-1" } });
    await ctx.db.query("UPDATE products SET barcode = NULL");
    await ediInboundHandler(ctx.db, ctx.world.tenantId, orders("R2", "PO-ART", "0000000000000", 2), "test");
    expect((await ctx.db.query("SELECT l.quantity FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE o.number = 'PO-ART'")).rows[0].quantity).toBe(2);
  });
});

describe("EDI message types", () => {
  it("answers an order with ORDRSP and CONTRL, a refusal with a rejecting ORDRSP, and reads RECADV and CONTRL back", async () => {
    await addPartner({ sendOrdrsp: true, sendContrl: true });
    const { ediInboundHandler } = await import("../src/services/edi.js");
    await stock(10);
    await ediInboundHandler(ctx.db, ctx.world.tenantId, orders("R1", "PO-1"), "test");
    const ordrsp = (await outbox("ORDRSP"))[0], contrl = (await outbox("CONTRL"))[0];
    expect(parseInterchange(ordrsp.raw).messages[0].segments.find((s) => s.tag === "BGM")!.elements).toEqual([["231"], ["PO-1"], ["29"]]);
    const ack = readContrl(parseInterchange(contrl.raw).messages[0].segments);
    expect(ack).toMatchObject({ interchangeRef: "R1", accepted: true });
    // refused order
    await expect(ediInboundHandler(ctx.db, ctx.world.tenantId, orders("R2", "PO-2", "9999999999994"), "test")).rejects.toMatchObject({ code: "unknown_product" });
    const rejected = (await outbox("ORDRSP")).find((m) => m.order_number === "PO-2");
    expect(parseInterchange(rejected.raw).messages[0].segments.find((s) => s.tag === "BGM")!.elements[2]).toEqual(["27"]);
    // syntax error: CONTRL rejects
    await expect(ediInboundHandler(ctx.db, ctx.world.tenantId, orders("R3", "PO-3").replace("UNT+11+1", "UNT+99+1"), "test")).rejects.toMatchObject({ code: "edi_envelope" });
    const nacks = (await outbox("CONTRL")).map((m) => readContrl(parseInterchange(m.raw).messages[0].segments));
    expect(nacks.filter((n) => !n.accepted).map((n) => n.interchangeRef)).toEqual(["R3"]);

    // The partner confirms our CONTRL for an outgoing message, then receives goods with a discrepancy.
    await shipAll("PO-1");
    const desadv = (await outbox("DESADV"))[0];
    expect(desadv).toBeTruthy();
    const pc = buildContrl({ sender: { id: "5412345000013", qualifier: "14" }, recipient: { id: "4056789000019", qualifier: "14" }, interchangeRef: "C1", at: new Date(), messageRef: "1", ackRef: desadv.interchange_ref, ackSender: "4056789000019", ackSenderQualifier: "14", ackRecipient: "5412345000013", ackRecipientQualifier: "14", accepted: true });
    await ediInboundHandler(ctx.db, ctx.world.tenantId, pc, "test");
    expect((await ctx.db.query("SELECT status FROM edi_messages WHERE id = $1", [desadv.id])).rows[0].status).toBe("acked");
    const recadv = ["UNA:+.? '", "UNB+UNOC:3+5412345000013:14+4056789000019:14+260303:0900+RA1'", "UNH+1+RECADV:D:96A:UN:EAN005'", "BGM+632+RCV-1+9'", "RFF+DQ:PO-1'", `LIN+1++${UNIT}:EN'`, "QTY+194:3'", "QTY+12:4'", "UNT+7+1'", "UNZ+1+RA1'"].join("\n");
    expect(readRecadv(parseInterchange(recadv).messages[0].segments).lines[0]).toMatchObject({ received: 3, despatched: 4 });
    const sub = (await ctx.db.query("INSERT INTO automation_endpoints(tenant_id, name, kind, url, secret, inbound_key_hash, events) VALUES ($1,'x','generic','https://203.0.113.10/h','s','h',ARRAY['edi.recadv']) RETURNING id", [ctx.world.tenantId])).rows[0].id;
    await ediInboundHandler(ctx.db, ctx.world.tenantId, recadv, "test");
    const row = (await ctx.db.query("SELECT last_error FROM edi_messages WHERE message_type = 'RECADV'")).rows[0];
    expect(row.last_error).toContain("sent 4, received 3");
    const ev = (await ctx.db.query("SELECT payload FROM automation_deliveries WHERE endpoint_id = $1", [sub])).rows[0].payload;
    expect(ev.discrepancies).toHaveLength(1);
    expect(ev.order).toBe("PO-1");
  });

  it("builds an INVOIC when an invoice is issued to a partner customer", async () => {
    await addPartner({ sendInvoic: true });
    await withTx(ctx.db, async (tx) => {
      expect(await queueInvoic(tx, ctx.world.tenantId, { number: "INV-1", customer: "BigRetail", periodFrom: "2026-03-01", periodTo: "2026-03-31", orderNumbers: ["PO-1"], lines: [{ description: "Pallet positions per day", quantity: 30, rate: 1.5, amount: 45 }], subtotal: 45, tax: 9.9, total: 54.9 })).toBe(1);
    });
    const raw = (await outbox("INVOIC"))[0].raw as string;
    const seg = parseInterchange(raw).messages[0].segments;
    expect(seg.find((s) => s.tag === "BGM")!.elements[1]).toEqual(["INV-1"]);
    expect(seg.filter((s) => s.tag === "MOA").map((s) => s.elements[0].join(":"))).toEqual(["203:45.00", "79:45.00", "125:45.00", "124:9.90", "77:54.90"]);
    expect(seg.find((s) => s.tag === "TAX")!.elements[4]).toEqual(["", "", "", "22"]);
    void buildInvoic;
  });

  it("uses the version and association code of the partner's profile", async () => {
    await addPartner({ profile: { version: "D01B", association: { DESADV: "EAN011" } }, sendOrdrsp: true });
    const { ediInboundHandler } = await import("../src/services/edi.js");
    await ediInboundHandler(ctx.db, ctx.world.tenantId, orders("R1", "PO-1"), "test");
    const unh = parseInterchange((await outbox("ORDRSP"))[0].raw).messages[0].segments[0];
    expect(unh.elements[1]).toEqual(["ORDRSP", "D", "01B", "UN", ""]);
  });
});

describe("shared rate limiting and the open API address", () => {
  it("counts across callers through the database", async () => {
    const t = 1_700_000_000_000;
    expect([await hitShared(ctx.db, "k", 2, 60_000, t), await hitShared(ctx.db, "k", 2, 60_000, t + 1), await hitShared(ctx.db, "k", 2, 60_000, t + 2)]).toEqual([0, 0, expect.any(Number)]);
    expect(await hitShared(ctx.db, "k", 2, 60_000, t + 60_000)).toBe(0); // next window
    expect(await hitShared(ctx.db, "other", 2, 60_000, t)).toBe(0);
  });
});

describe("SFTP partner", () => {
  it("collects orders from the partner's folder and delivers the answers, through a real SSH connection", async () => {
    const s = await startSftp("partner", "Pw-9f3a7x");
    try {
      const pid = await addPartner({ transport: "sftp", sendOrdrsp: true, config: { host: "127.0.0.1", port: s.port, username: s.user, hostFingerprint: s.fingerprint, inboundDir: "/in", outboundDir: "/out" }, password: s.password });
      expect(process.env.EDI_SECRET_KEY).toBeTruthy();
      s.dirs.add("/in"); s.dirs.add("/out");
      s.files.set("/in/orders1.edi", Buffer.from(orders("S1", "PO-SFTP"), "latin1"));
      s.files.set("/in/bad.edi", Buffer.from("garbage"));
      await runAsTenant(ctx.world.tenantId, () => runEdiTransports(ctx.db));
      expect((await ctx.db.query("SELECT customer, status FROM orders WHERE number = 'PO-SFTP'")).rows[0]).toEqual({ customer: "BigRetail", status: "new" });
      expect([...s.files.keys()].filter((f) => f.startsWith("/in/processed/"))).toHaveLength(1);
      expect([...s.files.keys()].filter((f) => f.startsWith("/in/rejected/"))).toHaveLength(1);
      const out = [...s.files.keys()].filter((f) => f.startsWith("/out/") && f.endsWith(".edi"));
      expect(out).toHaveLength(1);
      expect(out[0]).toMatch(/ORDRSP_/);
      expect(parseInterchange(s.files.get(out[0])!.toString("latin1")).messages[0].type).toBe("ORDRSP");
      expect((await outbox("ORDRSP"))[0].status).toBe("sent");
      // the stored credentials are encrypted
      expect(JSON.stringify(await partnerRow())).not.toContain(s.password);
      // the API never shows them
      const list = (await ctx.app.inject({ method: "GET", url: "/edi/partners", headers: { cookie: await admin() } })).json().partners[0];
      expect(JSON.stringify(list)).not.toContain(s.password);
      expect(list.hasSecrets).toBe(true);
      // test button
      const t = (await ctx.app.inject({ method: "POST", url: `/edi/partners/${pid}/test`, headers: { cookie: await admin() } })).json();
      expect(t.ok).toBe(true);
    } finally { await s.close(); }
  }, 30_000);

  it("retries with backoff and gives up with a reason; a wrong host key is a failure", async () => {
    const s = await startSftp("partner", "Pw-9f3a7x");
    try {
      await addPartner({ transport: "sftp", sendContrl: true, config: { host: "127.0.0.1", port: s.port, username: s.user, hostFingerprint: "SHA256:" + "A".repeat(43) }, password: s.password });
      const { queueOut } = await import("../src/services/edi.js");
      const p = await partnerRow();
      await withTx(ctx.db, (tx) => queueOut(tx, p, "CONTRL", null, () => "UNB'"));
      expect(await deliverPartner(ctx.db, ctx.world.tenantId, p)).toBe(0);
      const m = (await outbox())[0];
      expect(m).toMatchObject({ status: "pending", attempts: 1 });
      expect(m.last_error).toMatch(/SFTP/);
      await ctx.db.query("UPDATE edi_messages SET attempts = 5, next_attempt_at = now() - interval '1 second'");
      await deliverPartner(ctx.db, ctx.world.tenantId, p);
      expect((await outbox())[0]).toMatchObject({ status: "nacked" });
      expect((await ctx.app.inject({ method: "POST", url: `/edi/messages/${m.id}/retry`, headers: { cookie: await admin() } })).statusCode).toBe(200);
      expect((await outbox())[0].status).toBe("pending");
    } finally { await s.close(); }
  }, 30_000);

  it("insists on a host key fingerprint", async () => {
    const r = await ctx.app.inject({ method: "POST", url: "/edi/partners", headers: { cookie: await admin() }, payload: { name: "X", partnerId: "1", ourId: "2", siteId: ctx.world.siteId, transport: "sftp", config: { host: "h", username: "u" } } });
    expect(r.json().error).toBe("sftp_fingerprint");
  });
});

describe("AS2 partner", () => {
  async function setup() {
    const them = await generateIdentity("retailer");
    const pid = await addPartner({ transport: "as2", sendOrdrsp: true, config: { as2From: "RETAILER", as2To: "STOKKA", url: "https://203.0.113.20/as2" }, partnerCert: them.cert });
    const cookie = await admin();
    const gen = (await ctx.app.inject({ method: "POST", url: `/edi/partners/${pid}/generate-certificate`, headers: { cookie } })).json();
    expect(gen.certificate).toContain("BEGIN CERTIFICATE");
    const p = await partnerRow();
    return { them, pid, ourCert: p.our_cert as string, cookie };
  }

  it("receives a signed and encrypted order over HTTP and answers with a signed receipt", async () => {
    const { them, ourCert } = await setup();
    const msg = await buildAs2({ payload: Buffer.from(orders("A1", "PO-AS2")), filename: "o.edi", from: "RETAILER", to: "STOKKA", ourCert: them.cert, ourKey: them.key, partnerCert: ourCert });
    const r = await ctx.app.inject({ method: "POST", url: "/edi/as2", headers: { ...msg.headers }, payload: msg.body });
    expect(r.statusCode, r.body).toBe(200);
    const mdn = await readMdn({ headers: r.headers as Record<string, string>, body: r.rawPayload, partnerCert: ourCert, expectedMic: msg.mic });
    expect(mdn).toMatchObject({ ok: true, micMatches: true });
    expect((await ctx.db.query("SELECT status FROM orders WHERE number = 'PO-AS2'")).rows[0].status).toBe("new");
    // the same message again is recognised, not repeated
    const again = await ctx.app.inject({ method: "POST", url: "/edi/as2", headers: { ...msg.headers }, payload: msg.body });
    expect((await readMdn({ headers: again.headers as Record<string, string>, body: again.rawPayload, partnerCert: ourCert, expectedMic: msg.mic })).ok).toBe(true);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n).toBe(1);
  }, 60_000);

  it("reports processing failures in the receipt, and refuses strangers and forged signatures", async () => {
    const { them, ourCert } = await setup();
    const stranger = await generateIdentity("stranger");
    const bad = await buildAs2({ payload: Buffer.from(orders("A2", "PO-X", "9999999999994")), filename: "o.edi", from: "RETAILER", to: "STOKKA", ourCert: them.cert, ourKey: them.key, partnerCert: ourCert });
    const r = await ctx.app.inject({ method: "POST", url: "/edi/as2", headers: { ...bad.headers }, payload: bad.body });
    const m = await readMdn({ headers: r.headers as Record<string, string>, body: r.rawPayload, partnerCert: ourCert, expectedMic: bad.mic });
    expect(m.ok).toBe(false);
    expect(m.text).toMatch(/No product/);
    const forged = await buildAs2({ payload: Buffer.from(orders("A3", "PO-Y")), filename: "o.edi", from: "RETAILER", to: "STOKKA", ourCert: stranger.cert, ourKey: stranger.key, partnerCert: ourCert });
    const f = await ctx.app.inject({ method: "POST", url: "/edi/as2", headers: { ...forged.headers }, payload: forged.body });
    expect((await readMdn({ headers: f.headers as Record<string, string>, body: f.rawPayload, partnerCert: ourCert, expectedMic: forged.mic })).ok).toBe(false);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n).toBe(0);
    const unknown = await ctx.app.inject({ method: "POST", url: "/edi/as2", headers: { ...bad.headers, "as2-from": "NOBODY" }, payload: bad.body });
    expect(unknown.statusCode).toBe(401);
  }, 60_000);

  it("sends an outgoing message, checks the partner's receipt and its integrity code", async () => {
    const { them, ourCert, pid } = await setup();
    const { queueOut } = await import("../src/services/edi.js");
    const p = await partnerRow();
    await withTx(ctx.db, (tx) => queueOut(tx, p, "CONTRL", null, (env) => buildContrl({ ...env, ackRef: "Z", ackSender: "a", ackSenderQualifier: "14", ackRecipient: "b", ackRecipientQualifier: "14", accepted: true })));
    let sentTo = "";
    const post = async (url: string, headers: Record<string, string>, body: Buffer) => {
      sentTo = url;
      // the partner decrypts, verifies with our certificate, and returns a signed receipt
      const got = await readAs2({ headers, body, ourCert: them.cert, ourKey: them.key, partnerCert: ourCert });
      expect(decodeEdi(got.payload)).toContain("CONTRL");
      const mdn = await buildMdn({ originalMessageId: headers["message-id"], from: "RETAILER", to: "STOKKA", mic: got.mic, ok: true, ourCert: them.cert, ourKey: them.key });
      return { status: 200, headers: mdn.headers, body: mdn.body };
    };
    expect(await deliverPartner(ctx.db, ctx.world.tenantId, p, { post, lookup: async () => ["203.0.113.20"] })).toBe(1);
    expect(sentTo).toBe("https://203.0.113.20/as2");
    expect((await outbox())[0]).toMatchObject({ status: "sent" });
    // a receipt with another MIC is not trusted
    await withTx(ctx.db, (tx) => queueOut(tx, p, "CONTRL", null, (env) => buildContrl({ ...env, ackRef: "Z2", ackSender: "a", ackSenderQualifier: "14", ackRecipient: "b", ackRecipientQualifier: "14", accepted: true })));
    const lying = async (_u: string, headers: Record<string, string>) => {
      const mdn = await buildMdn({ originalMessageId: headers["message-id"], from: "RETAILER", to: "STOKKA", mic: "AAAA", ok: true, ourCert: them.cert, ourKey: them.key });
      return { status: 200, headers: mdn.headers, body: mdn.body };
    };
    expect(await deliverPartner(ctx.db, ctx.world.tenantId, p, { post: lying, lookup: async () => ["203.0.113.20"] })).toBe(0);
    expect((await outbox())[1].last_error).toMatch(/integrity code/);
    // the settings screen's certificate check
    const t = (await ctx.app.inject({ method: "POST", url: `/edi/partners/${pid}/test`, headers: { cookie: await admin() } })).json();
    expect(t.ok).toBe(true);
    void connectSftp;
  }, 60_000);
});
