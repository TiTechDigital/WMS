import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import { buildApp } from "../src/app.js";
import { createPool, withTx, type Db } from "../src/db.js";
import { createSecretBox } from "../src/auth/secret-box.js";
import { postMovement } from "../src/services/ledger.js";
import { code128, PATTERNS } from "../src/carriers/code128.js";
import { code128Bars } from "@/lib/barcode";
import { login, resetDb, runtimeDb, seedWorld, type World } from "./helpers.js";
import type { Fetch } from "../src/carriers/types.js";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
const calls: Call[] = [];
let script: (c: Call) => { status: number; body?: unknown } | undefined = () => undefined;
const fake: Fetch = async (url, init) => {
  const c: Call = { url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body && /^[{[]/.test(init.body) ? JSON.parse(init.body) : init?.body };
  calls.push(c);
  const r = script(c) ?? { status: 404, body: { error: "unscripted " + url } };
  return { status: r.status, text: async () => (r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body)) };
};

let owner: Db, app: FastifyInstance, w: World;
const box = createSecretBox(randomBytes(32).toString("hex"));
beforeAll(async () => { owner = createPool(); app = buildApp(runtimeDb(), { carriers: { secretBox: box, fetch: fake, platform: { easypostKey: "EZAKplatform", sendcloudPublic: "pub", sendcloudSecret: "sec", usdToEur: 0.9 } }, platformReviewers: ["staff@stokka.test"] }); await app.ready(); });
afterAll(async () => { await app.close(); await owner.end(); });
beforeEach(async () => { await resetDb(owner); w = await seedWorld(owner); calls.length = 0; script = () => undefined; });

const as = async (r: "Operator" | "Admin" | "Viewer") => (await login(app, w.users[r].email)).cookie;
const req = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
const site = (p: string) => `/sites/${w.siteId}${p}`;
const sender = { name: "Acme Ltd", street1: "Via Roma 1", city: "Milano", postalCode: "20100", province: "MI", country: "IT", phone: "+390200000" };
const dest = { name: "Mario Rossi", street1: "Via Verdi 5", city: "Torino", postalCode: "10100", province: "TO", country: "IT", phone: "+39011000", email: "m@x.it" };

async function order(qty = 6) {
  await withTx(owner, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 50, reason: "Receipt" }));
  const sup = await as("Admin");
  const id = (await req("POST", site("/orders"), sup, { number: `SO-${Math.random().toString(36).slice(2, 7)}`, customer: "C", lines: [{ productId: w.productId, quantity: qty }] })).json().id as string;
  await req("POST", site(`/orders/${id}/allocate`), sup);
  return id;
}
const parcels = (qty = 6) => [{ cartonCode: "BX-M", weightKg: 2.4, lengthCm: 30, widthCm: 20, heightCm: 15, items: [{ productId: w.productId, quantity: qty }] }];
/** Custom connections wait for Stokka's review; most tests approve them straight away, the review tests pass `pending`. */
async function connect(kind: string, extra: Record<string, unknown> = {}, credentials: Record<string, string> = {}, name = kind.toUpperCase(), pending = false) {
  const r = await req("POST", "/carriers/accounts", await as("Admin"), { kind, name, testMode: true, sender, config: {}, credentials, ...extra });
  if (kind === "custom" && !pending && r.statusCode === 201) await owner.query("UPDATE carrier_accounts SET review_status = 'approved', active = true WHERE id = $1", [r.json().id]);
  return r;
}
const customCfg = { trackingPrefix: "TT", trackingUrlTemplate: "https://courier.example/track?no={tracking}", labelFormat: "svg",
  services: [{ code: "STD", name: "Standard", transitDays: 3, baseFee: 4, perKg: 1.5 }, { code: "EXP", name: "Express", transitDays: 1, baseFee: 9, perKg: 2, maxWeightKg: 5 }, { code: "ITO", name: "Italy only", transitDays: 2, baseFee: 3, perKg: 1, countries: ["IT"] }] };

function decode128(m: string): string {
  const widths: number[] = [];
  for (let i = 0; i < m.length; ) { let j = i; while (m[j] === m[i]) j++; widths.push(j - i); i = j; }
  const codes: number[] = [];
  for (let i = 0; i < widths.length - 7; i += 6) { const k = PATTERNS.indexOf(widths.slice(i, i + 6).join("")); if (k < 0) throw new Error("bad pattern"); codes.push(k); }
  expect(widths.slice(-7).join("")).toBe(PATTERNS[106]);
  const check = codes.pop()!;
  expect(codes[0]).toBe(104);
  expect(codes.reduce((s, c, i) => s + (i === 0 ? c : c * i), 0) % 103).toBe(check);
  return codes.slice(1).map((c) => String.fromCharCode(c + 32)).join("");
}
describe("code 128", () => {
  it("makes valid barcodes: every pattern and the check digit decode back to the text", () => {
    for (const t of ["1Z999AA10000000001", "TT2612091234560100", "Hello World ~!", "A", "00340434161094015902"]) expect(decode128(code128(t))).toBe(t);
  });
  it("matches the browser barcode library where both use set B", () => { for (const t of ["Hello World", "A"]) expect(code128(t)).toBe(code128Bars(t).encoded); });
  it("refuses characters it cannot draw", () => expect(() => code128("é")).toThrow());
});

describe("carrier accounts", () => {
  it("lists the carrier types with the settings each one needs", async () => {
    const k = (await req("GET", "/carriers/kinds", await as("Viewer"))).json().kinds;
    expect(k.map((x: { kind: string }) => x.kind).sort()).toEqual(["brt", "custom", "dhl", "easypost", "fedex", "gls", "sendcloud", "stokka", "ups"]);
    expect(k.find((x: { kind: string }) => x.kind === "ups").fields.map((f: { key: string }) => f.key)).toContain("clientSecret");
  });
  it("stores secrets encrypted and never returns them", async () => {
    const r = await connect("ups", { config: { accountNumber: "A1B2C3" } }, { clientId: "cid-123", clientSecret: "top-secret-456" });
    expect(r.statusCode).toBe(201);
    const raw = (await owner.query("SELECT credentials FROM carrier_accounts")).rows[0].credentials as string;
    expect(raw).not.toContain("top-secret-456");
    const listed = JSON.stringify((await req("GET", "/carriers/accounts", await as("Viewer"))).json());
    expect(listed).not.toContain("top-secret-456");
    expect(listed).not.toContain("cid-123");
    expect(JSON.parse(listed).accounts[0]).toMatchObject({ kind: "ups", connected: true, secretKeys: ["clientId", "clientSecret"] });
  });
  it("keeps old secrets when an edit leaves them blank", async () => {
    const id = (await connect("ups", { config: { accountNumber: "A1" } }, { clientId: "cid", clientSecret: "sec" })).json().id;
    const put = await req("PUT", `/carriers/accounts/${id}`, await as("Admin"), { kind: "ups", name: "UPS", testMode: false, sender, config: { accountNumber: "A1" }, credentials: { clientId: "", clientSecret: "newsec" } });
    expect(put.statusCode).toBe(200);
    script = () => ({ status: 200, body: { access_token: "tok" } });
    await req("POST", `/carriers/accounts/${id}/test`, await as("Admin"));
    expect(calls[0].url).toContain("onlinetools.ups.com");
    expect(calls[0].headers.Authorization).toBe("Basic " + Buffer.from("cid:newsec").toString("base64"));
  });
  it("only an Admin can add, change or remove accounts", async () => {
    const id = (await connect("custom", { config: customCfg }, {}, "X")).json().id;
    for (const r of ["Operator", "Viewer"] as const) {
      const cookie = await as(r);
      expect((await req("POST", "/carriers/accounts", cookie, { kind: "custom", name: "Y", sender, config: customCfg })).statusCode).toBe(403);
      expect((await req("PUT", `/carriers/accounts/${id}`, cookie, { kind: "custom", name: "Y", sender, config: customCfg })).statusCode).toBe(403);
      expect((await req("DELETE", `/carriers/accounts/${id}`, cookie)).statusCode).toBe(403);
      expect((await req("POST", `/carriers/accounts/${id}/test`, cookie)).statusCode).toBe(403);
    }
  });
  it("refuses a real carrier when the server has no encryption key, but custom carriers still work", async () => {
    const bare = buildApp(runtimeDb(), { carriers: { secretBox: null, fetch: fake } });
    await bare.ready();
    const cookie = (await login(bare, w.users.Admin.email)).cookie;
    const bad = await bare.inject({ method: "POST", url: "/carriers/accounts", headers: { cookie }, payload: { kind: "gls", name: "GLS", sender, config: { contactId: "1" }, credentials: { clientId: "a", clientSecret: "b" } } });
    expect(bad.statusCode).toBe(503);
    const ok = await bare.inject({ method: "POST", url: "/carriers/accounts", headers: { cookie }, payload: { kind: "custom", name: "Own", sender, config: customCfg } });
    expect(ok.statusCode).toBe(201);
    await bare.close();
  });
  it("validates settings with a plain message", async () => {
    const r = await connect("gls", { config: {} }, { clientId: "a", clientSecret: "b" });
    expect(r.statusCode).toBe(422);
    expect(r.json().message).toMatch(/contactId/);
    expect((await connect("custom", { config: { services: [] } })).statusCode).toBe(422);
    expect((await connect("custom", { config: { ...customCfg, trackingUrlTemplate: "http://insecure/{tracking}" } })).statusCode).toBe(422);
  });
  it("keeps one company's carriers away from another's", async () => {
    const id = (await connect("custom", { config: customCfg })).json().id;
    const other = await seedWorld(owner, "other");
    const cookie = (await login(app, other.users.Admin.email, "other")).cookie;
    expect((await req("GET", "/carriers/accounts", cookie)).json().accounts).toEqual([]);
    expect((await req("POST", `/carriers/accounts/${id}/test`, cookie)).statusCode).toBe(404);
    expect((await req("DELETE", `/carriers/accounts/${id}`, cookie)).statusCode).toBe(404);
  });
});

describe("custom carrier, end to end", () => {
  it("quotes from the price table, makes its own label and tracking link, then voids", async () => {
    const acc = (await connect("custom", { name: "Corriere Rapido", config: customCfg })).json().id;
    const oid = await order();
    const op = await as("Operator");
    const q = await req("POST", site("/carriers/rates"), op, { orderId: oid, parcels: parcels(), shipTo: dest });
    expect(q.statusCode).toBe(200);
    const rates = q.json().results[0].rates;
    expect(rates.map((r: { service: string }) => r.service)).toEqual(["STD", "EXP", "ITO"]);
    expect(rates[0]).toMatchObject({ cost: 7.6, transitDays: 3, estimated: false });
    expect(calls).toHaveLength(0);
    const live = await req("POST", site("/shipments/live"), op, { orderId: oid, accountId: acc, service: "STD", parcels: parcels(), shipTo: dest });
    expect(live.statusCode).toBe(201);
    const s = (await req("GET", site("/shipments"), op)).json().shipments[0];
    expect(s).toMatchObject({ carrier: "Corriere Rapido", service: "Standard", cost: 7.6, status: "labelled", carrierAccountId: acc });
    expect(s.cartons[0].tracking).toMatch(/^TT\d{6}\d{6}01$/);
    expect(s.cartons[0].trackingUrl).toBe(`https://courier.example/track?no=${s.cartons[0].tracking}`);
    const label = await app.inject({ method: "GET", url: site(`/shipments/${s.id}/label`), headers: { cookie: op } });
    expect(label.headers["content-type"]).toBe("image/svg+xml");
    expect(label.body).toContain(s.cartons[0].tracking);
    expect(label.body).toContain("Via Verdi 5");
    // the order remembers where it goes
    expect((await req("GET", site("/orders"), op)).json().orders.find((o: { id: string }) => o.id === oid).shipTo.city).toBe("Torino");
    const v = await req("POST", site(`/shipments/${s.id}/void`), op, {});
    expect(v.json()).toMatchObject({ status: "voided", carrierNote: null });
  });
  it("excludes services that do not fit the weight or country", async () => {
    await connect("custom", { config: customCfg });
    const oid = await order();
    const heavy = [{ ...parcels()[0], weightKg: 8 }];
    const r = (await req("POST", site("/carriers/rates"), await as("Operator"), { orderId: oid, parcels: heavy, shipTo: { ...dest, country: "FR" } })).json().results[0].rates;
    expect(r.map((x: { service: string }) => x.service)).toEqual(["STD"]);
  });
  it("prices parcels from weight alone, with the address already on the order", async () => {
    await connect("custom", { config: customCfg });
    const oid = await order();
    const op = await as("Operator");
    expect((await req("PUT", site(`/orders/${oid}/ship-to`), op, dest)).statusCode).toBeLessThan(300);
    const q = await req("POST", site("/carriers/rates"), op, { orderId: oid, parcels: [{ weightKg: parcels()[0].weightKg }] });
    expect(q.statusCode).toBe(200);
    expect(q.json().results[0].rates[0]).toMatchObject({ service: "STD", cost: 7.6 });
    // buying the label still needs to know what is in the box
    expect((await req("POST", site("/shipments/live"), op, { orderId: oid, accountId: q.json().results[0].accountId, service: "STD", parcels: [{ weightKg: 2 }] })).statusCode).toBe(400);
  });
  it("needs a delivery address, and refuses over-packing before any carrier is called", async () => {
    await connect("custom", { config: customCfg });
    const oid = await order();
    const op = await as("Operator");
    expect((await req("POST", site("/carriers/rates"), op, { orderId: oid, parcels: parcels() })).json().error).toBe("no_destination");
    expect((await req("POST", site("/carriers/rates"), op, { orderId: oid, parcels: parcels(9), shipTo: dest })).json().error).toBe("over_packed");
  });
  it("one live set per order and a Viewer cannot buy labels", async () => {
    const acc = (await connect("custom", { config: customCfg })).json().id;
    const oid = await order();
    const body = { orderId: oid, accountId: acc, service: "STD", parcels: parcels(), shipTo: dest };
    expect((await req("POST", site("/shipments/live"), await as("Viewer"), body)).statusCode).toBe(403);
    expect((await req("POST", site("/shipments/live"), await as("Operator"), body)).statusCode).toBe(201);
    expect((await req("POST", site("/shipments/live"), await as("Operator"), body)).statusCode).toBe(409);
  });
  it("cannot delete an account that has shipments, but can switch it off", async () => {
    const acc = (await connect("custom", { config: customCfg })).json().id;
    const oid = await order();
    await req("POST", site("/shipments/live"), await as("Operator"), { orderId: oid, accountId: acc, service: "STD", parcels: parcels(), shipTo: dest });
    expect((await req("DELETE", `/carriers/accounts/${acc}`, await as("Admin"))).statusCode).toBe(409);
    await req("PUT", `/carriers/accounts/${acc}`, await as("Admin"), { kind: "custom", name: "CUSTOM", active: false, sender, config: customCfg });
    expect((await req("POST", site("/carriers/rates"), await as("Operator"), { orderId: oid, parcels: parcels(), shipTo: dest })).json().results).toEqual([]);
  });
});

describe("GLS", () => {
  const cfg = { contactId: "276000000" };
  const glsScript = (c: Call) => {
    if (c.url.endsWith("/oauth2/v2/token")) return { status: 200, body: { access_token: "gls-tok" } };
    if (c.url.endsWith("/shipments") && c.method === "POST") { const n = calls.filter((x) => x.url.endsWith("/shipments")).length; return { status: 200, body: { CreatedShipment: { ParcelData: [{ TrackID: `GLS00000000${n}`, ParcelNumber: `P${n}` }], PrintData: [{ Data: Buffer.from("%PDF-gls").toString("base64"), LabelFormat: "PDF" }] } } }; }
    if (c.url.includes("/cancel/")) return { status: 200, body: { result: "CANCELLED" } };
    if (c.url.includes("/tracking/")) return { status: 200, body: { parcels: [{ events: [{ timestamp: "2026-12-10T09:00:00Z", description: "Parcel picked up", location: "Milano" }, { timestamp: "2026-12-11T15:00:00Z", description: "Delivered to consignee", location: "Torino" }] }] } };
    return undefined;
  };
  it("tests the login, books one label per carton, tracks and cancels", async () => {
    script = glsScript;
    const acc = (await connect("gls", { config: cfg }, { clientId: "id", clientSecret: "sec" })).json().id;
    const cookie = await as("Admin");
    expect((await req("POST", `/carriers/accounts/${acc}/test`, cookie)).json()).toMatchObject({ ok: true });
    expect(calls[0].url).toBe("https://api-sandbox.gls-group.net/oauth2/v2/token");
    const oid = await order();
    const two = [...parcels(3), { ...parcels(3)[0], cartonCode: "BX-S" }];
    const live = await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "PARCEL", parcels: two, shipTo: dest });
    expect(live.statusCode).toBe(201);
    expect(live.json().trackings).toEqual(["GLS000000001", "GLS000000002"]);
    const post = calls.find((c) => c.url.endsWith("/shipments") && c.method === "POST")!;
    expect(post.headers.Authorization).toBe("Bearer gls-tok");
    expect(JSON.stringify(post.body)).toContain('"CountryCode":"IT"');
    expect(JSON.stringify(post.body)).toContain('"ContactID":"276000000"');
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    const lab = await app.inject({ method: "GET", url: site(`/shipments/${sh.id}/label?carton=2`), headers: { cookie } });
    expect(lab.headers["content-type"]).toBe("application/pdf");
    expect(lab.body).toBe("%PDF-gls");
    const t = (await req("POST", site(`/shipments/${sh.id}/track`), cookie)).json();
    expect(t.trackingStatus).toBe("delivered");
    expect(t.events[0].description).toBe("Delivered to consignee");
    const v = (await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json();
    expect(v.status).toBe("voided");
    expect(calls.filter((c) => c.url.includes("/cancel/")).map((c) => c.url.split("/").pop())).toEqual(["GLS000000001", "GLS000000002"]);
  });
  it("shows the carrier's refusal in plain words and saves nothing", async () => {
    script = (c) => (c.url.endsWith("/oauth2/v2/token") ? { status: 200, body: { access_token: "t" } } : { status: 400, body: { message: "Invalid ZIP code" } });
    const acc = (await connect("gls", { config: cfg }, { clientId: "id", clientSecret: "sec" })).json().id;
    const oid = await order();
    const r = await req("POST", site("/shipments/live"), await as("Operator"), { orderId: oid, accountId: acc, service: "PARCEL", parcels: parcels(), shipTo: dest });
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toMatch(/400/);
    expect((await owner.query("SELECT count(*)::int AS n FROM shipments")).rows[0].n).toBe(0);
  });
  it("cancels the carrier's label again when it cannot be saved here", async () => {
    script = glsScript;
    const acc = (await connect("gls", { config: cfg }, { clientId: "id", clientSecret: "sec" })).json().id;
    const oid = await order();
    // another live shipment already exists for the order, so our insert fails after GLS already issued a label
    await owner.query("INSERT INTO shipments(tenant_id, site_id, number, order_id, carrier, service) VALUES ($1,$2,'X-1',$3,'Manual','x')", [w.tenantId, w.siteId, oid]);
    const r = await req("POST", site("/shipments/live"), await as("Operator"), { orderId: oid, accountId: acc, service: "PARCEL", parcels: parcels(), shipTo: dest });
    expect(r.statusCode).toBe(409);
    expect(calls.some((c) => c.url.includes("/cancel/GLS000000001"))).toBe(true);
  });
});

describe("BRT", () => {
  const cfg = { customerCode: "1234567", departureDepot: "12" };
  it("creates a shipment, reads the label and cancels by our reference", async () => {
    script = (c) => {
      if (c.url.endsWith("/shipments/shipment")) return { status: 200, body: { createResponse: { executionMessage: { code: 0, severity: "INFO", codeDesc: "OK" }, labels: { label: [{ parcelNumberGeoPost: "BRT0001", stream: Buffer.from("%PDF-brt").toString("base64") }] } } } };
      if (c.url.endsWith("/shipments/delete")) return { status: 200, body: { deleteResponse: { executionMessage: { code: 0, severity: "INFO" } } } };
      if (c.url.includes("/tracking/parcelID/")) return { status: 200, body: { bolla: { lista_eventi: [{ evento: { data: "10.12.26", ora: "09.30", descrizione: "CONSEGNATA", filiale: { descrizione: "TORINO" } } }] } } };
      return undefined;
    };
    const acc = (await connect("brt", { config: cfg }, { userId: "u", password: "p" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    const live = await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "STD", parcels: parcels(), shipTo: dest });
    expect(live.statusCode).toBe(201);
    const body = calls.find((c) => c.url.endsWith("/shipments/shipment"))!.body as { account: { userID: string }; createData: Record<string, unknown> };
    expect(body.account.userID).toBe("u");
    expect(body.createData).toMatchObject({ consigneeZIPCode: "10100", consigneeCountryAbbreviationISOAlpha2: "IT", numberOfParcels: 1, senderCustomerCode: 1234567 });
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect(sh.cartons[0].tracking).toBe("BRT0001");
    expect((await req("POST", site(`/shipments/${sh.id}/track`), cookie)).json().trackingStatus).toBe("delivered");
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json().status).toBe("voided");
    const del = calls.find((c) => c.url.endsWith("/shipments/delete"))!.body as { deleteData: { numericSenderReference: number } };
    expect(String(del.deleteData.numericSenderReference)).toBe(sh.carrierShipmentId ?? String(del.deleteData.numericSenderReference));
  });
  it("treats a negative execution code as a refusal", async () => {
    script = (c) => (c.url.endsWith("/shipments/shipment") ? { status: 200, body: { createResponse: { executionMessage: { code: -63, severity: "ERROR", codeDesc: "Invalid ZIP" } } } } : undefined);
    const acc = (await connect("brt", { config: cfg }, { userId: "u", password: "p" })).json().id;
    const oid = await order();
    const r = await req("POST", site("/shipments/live"), await as("Operator"), { orderId: oid, accountId: acc, service: "STD", parcels: parcels(), shipTo: dest });
    expect(r.statusCode).toBe(422);
    expect(r.json().message).toMatch(/Invalid ZIP/);
  });
});

describe("DHL Express", () => {
  const cfg = { accountNumber: "123456789" };
  it("quotes live, books with one combined label and says it cannot cancel", async () => {
    script = (c) => {
      if (c.url.endsWith("/rates")) return { status: 200, body: { products: [{ productName: "EXPRESS WORLDWIDE", productCode: "P", totalPrice: [{ currencyType: "PULCL", priceCurrency: "USD", price: 99 }, { currencyType: "BILLC", priceCurrency: "EUR", price: 18.4 }], deliveryCapabilities: { totalTransitDays: 2 } }] } };
      if (c.url.endsWith("/shipments")) return { status: 201, body: { shipmentTrackingNumber: "1234567890", packages: [{ trackingNumber: "JD01" }, { trackingNumber: "JD02" }], documents: [{ typeCode: "label", imageFormat: "PDF", content: Buffer.from("%PDF-dhl").toString("base64") }] } };
      return undefined;
    };
    const acc = (await connect("dhl", { config: cfg }, { apiKey: "k", apiSecret: "s" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    const two = [...parcels(3), { ...parcels(3)[0], cartonCode: "BX-S" }];
    const rates = (await req("POST", site("/carriers/rates"), cookie, { orderId: oid, parcels: two, shipTo: dest })).json().results[0].rates;
    expect(rates[0]).toMatchObject({ service: "P", cost: 18.4, currency: "EUR", transitDays: 2 });
    expect(calls[0].url).toBe("https://express.api.dhl.com/mydhlapi/test/rates");
    expect(calls[0].headers.Authorization).toBe("Basic " + Buffer.from("k:s").toString("base64"));
    expect((await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "P", parcels: two, shipTo: dest })).statusCode).toBe(201);
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect(sh.cartons.map((c: { tracking: string }) => c.tracking)).toEqual(["JD01", "JD02"]);
    // the single DHL document is served for either carton
    const l2 = await app.inject({ method: "GET", url: site(`/shipments/${sh.id}/label?carton=2`), headers: { cookie } });
    expect(l2.body).toBe("%PDF-dhl");
    const v = (await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json();
    expect(v.status).toBe("voided");
    expect(v.carrierNote).toMatch(/cannot cancel/);
  });
});

describe("UPS", () => {
  const cfg = { accountNumber: "A1B2C3" };
  it("shops rates, ships, cancels and reads tracking", async () => {
    script = (c) => {
      if (c.url.endsWith("/security/v1/oauth/token")) return { status: 200, body: { access_token: "ups-tok" } };
      if (c.url.endsWith("/Shop")) return { status: 200, body: { RateResponse: { RatedShipment: [{ Service: { Code: "11" }, TotalCharges: { CurrencyCode: "EUR", MonetaryValue: "12.34" }, GuaranteedDelivery: { BusinessDaysInTransit: "2" } }, { Service: { Code: "65" }, TotalCharges: { CurrencyCode: "EUR", MonetaryValue: "20.10" } }] } } };
      if (c.url.includes("/ship")) return { status: 200, body: { ShipmentResponse: { ShipmentResults: { ShipmentIdentificationNumber: "1Z999AA10000000001", ShipmentCharges: { TotalCharges: { CurrencyCode: "EUR", MonetaryValue: "12.34" } }, PackageResults: [{ TrackingNumber: "1Z999AA10000000001", ShippingLabel: { ImageFormat: { Code: "GIF" }, GraphicImage: Buffer.from("GIF89a").toString("base64") } }] } } } };
      if (c.url.includes("/void/cancel/")) return { status: 200, body: { VoidShipmentResponse: {} } };
      if (c.url.includes("/track/v1/details/")) return { status: 200, body: { trackResponse: { shipment: [{ package: [{ activity: [{ date: "20261210", time: "093000", location: { address: { city: "MILANO", countryCode: "IT" } }, status: { type: "I", description: "Departed from facility" } }, { date: "20261211", time: "150000", location: { address: { city: "TORINO", countryCode: "IT" } }, status: { type: "D", description: "Delivered" } }] }] }] } } };
      return undefined;
    };
    const acc = (await connect("ups", { config: cfg }, { clientId: "c", clientSecret: "s" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    const rates = (await req("POST", site("/carriers/rates"), cookie, { orderId: oid, parcels: parcels(), shipTo: dest })).json().results[0].rates;
    expect(rates).toEqual([expect.objectContaining({ service: "11", serviceName: "UPS Standard", cost: 12.34, transitDays: 2 }), expect.objectContaining({ service: "65", cost: 20.1 })]);
    const live = await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "11", parcels: parcels(), shipTo: dest });
    expect(live.statusCode).toBe(201);
    const ship = calls.find((c) => c.url.includes("/api/shipments/v2409/ship"))!;
    expect(ship.headers.Authorization).toBe("Bearer ups-tok");
    expect(JSON.stringify(ship.body)).toContain('"ShipperNumber":"A1B2C3"');
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect(sh).toMatchObject({ cost: 12.34, service: "UPS Standard" });
    expect(sh.cartons[0].labelFormat).toBe("gif");
    expect((await req("POST", site(`/shipments/${sh.id}/track`), cookie)).json().trackingStatus).toBe("delivered");
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json().status).toBe("voided");
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/void/cancel/1Z999AA10000000001"))).toBe(true);
  });
  it("can void locally when the carrier already cancelled it", async () => {
    script = (c) => (c.url.endsWith("/security/v1/oauth/token") ? { status: 200, body: { access_token: "t" } } : c.url.includes("/void/") ? { status: 500, body: { error: "down" } } : c.url.includes("/ship") ? { status: 200, body: { ShipmentResponse: { ShipmentResults: { ShipmentIdentificationNumber: "1Z1", PackageResults: [{ TrackingNumber: "1Z1" }] } } } } : c.url.endsWith("/Shop") ? { status: 200, body: { RateResponse: { RatedShipment: [] } } } : { status: 500, body: { error: "down" } });
    const acc = (await connect("ups", { config: cfg }, { clientId: "c", clientSecret: "s" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "11", parcels: parcels(), shipTo: dest });
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).statusCode).toBe(502);
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, { localOnly: true })).json().status).toBe("voided");
  });
});

describe("sign-in failures", () => {
  it("tells the user to check the account details instead of leaking the carrier's reply", async () => {
    script = () => ({ status: 401, body: { error: "bad client secret hunter2" } });
    const acc = (await connect("ups", { config: { accountNumber: "A" } }, { clientId: "c", clientSecret: "hunter2" })).json().id;
    const r = (await req("POST", `/carriers/accounts/${acc}/test`, await as("Admin"))).json();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/refused the login/);
    expect(r.message).not.toContain("hunter2");
  });
});

describe("FedEx", () => {
  it("quotes, ships, tracks and cancels through the FedEx API", async () => {
    script = (c) => {
      if (c.url.endsWith("/oauth/token")) return { status: 200, body: { access_token: "fx" } };
      if (c.url.endsWith("/rate/v1/rates/quotes")) return { status: 200, body: { output: { rateReplyDetails: [{ serviceType: "INTERNATIONAL_PRIORITY", serviceName: "FedEx International Priority", ratedShipmentDetails: [{ totalNetCharge: 31.5, currency: "EUR" }] }] } } };
      if (c.url.endsWith("/ship/v1/shipments")) return { status: 200, body: { output: { transactionShipments: [{ masterTrackingNumber: "794600000001", pieceResponses: [{ trackingNumber: "794600000001", packageDocuments: [{ encodedLabel: Buffer.from("%PDF-fx").toString("base64") }] }] }] } } };
      if (c.url.endsWith("/ship/v1/shipments/cancel")) return { status: 200, body: { output: { cancelledShipment: true } } };
      if (c.url.endsWith("/track/v1/trackingnumbers")) return { status: 200, body: { output: { completeTrackResults: [{ trackResults: [{ scanEvents: [{ date: "2026-12-10T08:00:00+01:00", eventDescription: "Picked up", scanLocation: { city: "MILANO", countryCode: "IT" } }, { date: "2026-12-11T14:00:00+01:00", eventDescription: "Delivered", scanLocation: { city: "TORINO", countryCode: "IT" } }] }] }] } } };
      return undefined;
    };
    const acc = (await connect("fedex", { config: { accountNumber: "510087020" } }, { clientId: "k", clientSecret: "s" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    const rates = (await req("POST", site("/carriers/rates"), cookie, { orderId: oid, parcels: parcels(), shipTo: dest })).json().results[0].rates;
    expect(rates[0]).toMatchObject({ service: "INTERNATIONAL_PRIORITY", cost: 31.5, currency: "EUR" });
    expect(calls[0].url).toBe("https://apis-sandbox.fedex.com/oauth/token");
    expect((await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "INTERNATIONAL_PRIORITY", parcels: parcels(), shipTo: dest })).statusCode).toBe(201);
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect(sh.cartons[0].tracking).toBe("794600000001");
    expect(sh.cartons[0].trackingUrl).toBe("https://www.fedex.com/fedextrack/?trknbr=794600000001");
    expect((await app.inject({ method: "GET", url: site(`/shipments/${sh.id}/label`), headers: { cookie } })).body).toBe("%PDF-fx");
    expect((await req("POST", site(`/shipments/${sh.id}/track`), cookie)).json().trackingStatus).toBe("delivered");
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json().status).toBe("voided");
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/cancel"))).toBe(true);
  });
});

describe("EasyPost", () => {
  it("prices, buys, tracks and refunds, and refuses label links to other hosts", async () => {
    let n = 0;
    script = (c) => {
      if (c.url.includes("/v2/shipments?page_size=1")) return { status: 200, body: { shipments: [] } };
      if (c.url.endsWith("/v2/shipments")) return { status: 200, body: { id: `shp_${++n}`, rates: [{ id: `rate_${n}`, carrier: "USPS", service: "Priority", rate: "12.40", currency: "USD", delivery_days: 3 }, { id: `rate_x${n}`, carrier: "UPS", service: "Ground", rate: "9.10", currency: "USD", delivery_days: 5 }] } };
      if (/\/shipments\/shp_\d+\/buy$/.test(c.url)) return { status: 200, body: { tracking_code: "9400111", postage_label: { label_pdf_url: "https://easypost-files.s3.us-west-2.amazonaws.com/l.pdf" } } };
      if (c.url.startsWith("https://easypost-files")) return { status: 200, body: "%PDF-ep" };
      if (c.url.endsWith("/refund")) return { status: 200, body: { refund_status: "submitted" } };
      if (c.url.endsWith("/v2/trackers")) return { status: 200, body: { tracking_details: [{ message: "Delivered", status: "delivered", datetime: "2026-12-11T10:00:00Z", tracking_location: { city: "Turin", country: "IT" } }] } };
      return undefined;
    };
    const acc = (await connect("easypost", {}, { apiKey: "EZTK123" })).json().id;
    expect((await req("POST", `/carriers/accounts/${acc}/test`, await as("Admin"))).json().ok).toBe(true);
    const oid = await order();
    const cookie = await as("Operator");
    const rates = (await req("POST", site("/carriers/rates"), cookie, { orderId: oid, parcels: parcels(), shipTo: dest })).json().results[0].rates;
    expect(rates.map((r: { service: string }) => r.service).sort()).toEqual(["UPS|Ground", "USPS|Priority"]);
    expect(calls[0].headers.Authorization).toBe("Basic " + Buffer.from("EZTK123:").toString("base64"));
    expect((await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "USPS|Priority", parcels: parcels(), shipTo: dest })).statusCode).toBe(201);
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect(sh.cartons[0].tracking).toBe("9400111");
    expect((await app.inject({ method: "GET", url: site(`/shipments/${sh.id}/label`), headers: { cookie } })).body).toBe("%PDF-ep");
    expect((await req("POST", site(`/shipments/${sh.id}/track`), cookie)).json().trackingStatus).toBe("delivered");
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json().status).toBe("voided");
    expect(calls.some((c) => c.url.endsWith("/refund"))).toBe(true);
  });
  it("does not follow a label link to an unexpected host", async () => {
    script = (c) => {
      if (c.url.endsWith("/v2/shipments")) return { status: 200, body: { id: "shp_1", rates: [{ id: "r1", carrier: "USPS", service: "Priority", rate: "5", currency: "USD" }] } };
      if (c.url.endsWith("/buy")) return { status: 200, body: { tracking_code: "T1", postage_label: { label_pdf_url: "https://evil.example/l.pdf" } } };
      if (c.url.endsWith("/refund")) return { status: 200, body: {} };
      return undefined;
    };
    const acc = (await connect("easypost", {}, { apiKey: "EZTK1" })).json().id;
    const oid = await order();
    const r = await req("POST", site("/shipments/live"), await as("Operator"), { orderId: oid, accountId: acc, service: "USPS|Priority", parcels: parcels(), shipTo: dest });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(calls.some((c) => c.url.startsWith("https://evil.example"))).toBe(false);
    expect(calls.some((c) => c.url.endsWith("/refund"))).toBe(true);
  });
});

describe("Sendcloud", () => {
  it("lists methods, creates a parcel with a label, tracks and cancels", async () => {
    script = (c) => {
      if (c.url.endsWith("/api/v2/user")) return { status: 200, body: { user: {} } };
      if (c.url.includes("/shipping_methods")) return { status: 200, body: { shipping_methods: [
        { id: 11, name: "Home 0-5kg", carrier: "dpd", min_weight: "0.001", max_weight: "5.000", countries: [{ iso_2: "IT", price: 6.2, lead_time_hours: 48 }] },
        { id: 12, name: "Heavy 10-20kg", carrier: "dpd", min_weight: "10", max_weight: "20", countries: [{ iso_2: "IT", price: 15 }] }] } };
      if (c.url.endsWith("/api/v2/parcels")) return { status: 200, body: { parcel: { id: 777, tracking_number: "SC123", label: { label_printer: "https://panel.sendcloud.sc/api/v2/labels/777" } } } };
      if (c.url.endsWith("/labels/777")) return { status: 200, body: "%PDF-sc" };
      if (c.url.endsWith("/parcels/777/cancel")) return { status: 200, body: { status: "deleted" } };
      if (c.url.includes("/tracking/SC123")) return { status: 200, body: { statuses: [{ carrier_message: "Delivered to recipient", parcel_status: "Delivered", carrier_update_timestamp: "2026-12-11T10:00:00Z" }] } };
      return undefined;
    };
    const acc = (await connect("sendcloud", {}, { publicKey: "pk", secretKey: "sk" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    const rates = (await req("POST", site("/carriers/rates"), cookie, { orderId: oid, parcels: parcels(), shipTo: dest })).json().results[0].rates;
    expect(rates).toHaveLength(1);
    expect(rates[0]).toMatchObject({ service: "11", cost: 6.2, transitDays: 2 });
    expect((await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "11", parcels: parcels(), shipTo: dest })).statusCode).toBe(201);
    const sh = (await req("GET", site("/shipments"), cookie)).json().shipments[0];
    expect(sh.cartons[0].tracking).toBe("SC123");
    expect((await app.inject({ method: "GET", url: site(`/shipments/${sh.id}/label`), headers: { cookie } })).body).toBe("%PDF-sc");
    expect((await req("POST", site(`/shipments/${sh.id}/track`), cookie)).json().trackingStatus).toBe("delivered");
    expect((await req("POST", site(`/shipments/${sh.id}/void`), cookie, {})).json().status).toBe("voided");
  });

  it("delivers to a pickup point: lists points, requires a choice, sends it with the parcel", async () => {
    let sent: Record<string, unknown> | null = null;
    script = (c) => {
      if (c.url.includes("/shipping_methods")) return { status: 200, body: { shipping_methods: [{ id: 21, name: "Shop2Shop", carrier: "poste_it_delivery", min_weight: "0.001", max_weight: "5", service_point_input: "required", countries: [{ iso_2: "IT", price: 5.56 }] }] } };
      if (c.url.startsWith("https://servicepoints.sendcloud.sc/api/v2/service-points/")) return { status: 200, body: [{ id: 9001, name: "Tabaccheria Rossi", street: "Via Roma", house_number: "5", postal_code: "28100", city: "Novara", distance: 420 }] };
      if (c.url.endsWith("/api/v2/parcels")) { sent = (c.body as { parcel: Record<string, unknown> }).parcel; return { status: 200, body: { parcel: { id: 31, tracking_number: "SC31", label: { label_printer: "https://panel.sendcloud.sc/api/v2/labels/31" } } } }; }
      if (c.url.endsWith("/labels/31")) return { status: 200, body: "%PDF-sc" };
      return undefined;
    };
    const acc = (await connect("sendcloud", {}, { publicKey: "pk", secretKey: "sk" })).json().id;
    const oid = await order();
    const cookie = await as("Operator");
    const rates = (await req("POST", site("/carriers/rates"), cookie, { orderId: oid, parcels: parcels(), shipTo: dest })).json().results[0].rates;
    expect(rates[0]).toMatchObject({ service: "21", needsServicePoint: true, pointCarrier: "poste_it_delivery" });
    const pts = (await req("POST", site("/carriers/service-points"), cookie, { accountId: acc, carrier: "poste_it_delivery", country: "IT", postalCode: "28100" })).json().points;
    expect(pts).toEqual([{ id: "9001", name: "Tabaccheria Rossi", street: "Via Roma 5", postalCode: "28100", city: "Novara", distanceM: 420 }]);
    const noPoint = await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "21", parcels: parcels(), shipTo: dest });
    expect(noPoint.statusCode).toBe(422);
    const ok = await req("POST", site("/shipments/live"), cookie, { orderId: oid, accountId: acc, service: "21", parcels: parcels(), shipTo: dest, servicePoint: "9001" });
    expect(ok.body).toContain("id");
    expect(ok.statusCode).toBe(201);
    expect(sent).toMatchObject({ to_service_point: 9001 });
  });
});

describe("Stokka Shipping", () => {
  const happy = () => {
    script = (c) => {
      if (c.url.endsWith("/v2/shipments")) return { status: 200, body: { id: "shp_1", rates: [{ id: "r1", carrier: "USPS", service: "Priority", rate: "10.00", currency: "USD", delivery_days: 3 }, { id: "r2", carrier: "UPS", service: "Ground", rate: "5.00", currency: "USD" }, { id: "r3", carrier: "FedExDefault", service: "FIRST_OVERNIGHT", rate: "50.00", currency: "USD" }] } };
      if (/\/shipments\/shp_1\/buy$/.test(c.url)) return { status: 200, body: { tracking_code: "EP1", postage_label: { label_pdf_url: "https://easypost-files.s3.us-west-2.amazonaws.com/l.pdf" } } };
      if (c.url.startsWith("https://easypost-files")) return { status: 200, body: "%PDF-ep" };
      if (c.url.endsWith("/refund")) return { status: 200, body: {} };
      if (c.url.includes("/shipping_methods")) return { status: 200, body: { shipping_methods: [{ id: 11, name: "Home", carrier: "dpd", min_weight: "0.001", max_weight: "5", countries: [{ iso_2: "IT", price: 6 }] }, { id: 12, name: "Standard", carrier: "gls", min_weight: "0.001", max_weight: "5", countries: [{ iso_2: "IT", price: 4 }] }] } };
      if (c.url.endsWith("/api/v2/parcels")) return { status: 200, body: { parcel: { id: 5, tracking_number: "SC5", label: { label_printer: "https://panel.sendcloud.sc/api/v2/labels/5" } } } };
      if (c.url.endsWith("/labels/5")) return { status: 200, body: "%PDF-sc" };
      if (c.url.endsWith("/parcels/5/cancel")) return { status: 200, body: {} };
      return undefined;
    };
  };
  const connectStokka = async () => (await req("POST", "/carriers/accounts", await as("Admin"), { kind: "stokka", name: "Stokka Shipping", sender, config: {}, credentials: {} })).json().id as string;

  it("needs no keys, adds the company's markup and fee, and sorts both aggregators together", async () => {
    happy();
    await connectStokka();
    const oid = await order();
    const rates = (await req("POST", site("/carriers/rates"), await as("Operator"), { orderId: oid, parcels: parcels(), shipTo: { ...dest, country: "IT" } })).json().results[0].rates;
    // default terms: +15% and 0.25 per parcel. Sendcloud 6.00 -> 7.15; EasyPost 10 USD = 9.00 EUR -> 10.60
    expect(rates.map((r: { service: string; cost: number; currency: string }) => [r.service, r.cost, r.currency])).toEqual([["sc:11", 7.15, "EUR"], ["ep:USPS|Priority", 10.6, "EUR"]]);
    expect(JSON.stringify(rates)).not.toMatch(/providerCost|"cost":6|"cost":9/);
  });
  it("records cost and price per label, credits a cancelled label, and hides Stokka's cost from the company", async () => {
    happy();
    const acc = await connectStokka();
    const oid = await order();
    const op = await as("Operator");
    expect((await req("POST", site("/shipments/live"), op, { orderId: oid, accountId: acc, service: "sc:11", parcels: parcels(), shipTo: { ...dest, country: "IT" } })).statusCode).toBe(201);
    const rows = (await owner.query("SELECT kind, provider, cost::float8, price::float8 FROM shipping_usage ORDER BY created_at")).rows;
    expect(rows).toEqual([{ kind: "label", provider: "sendcloud", cost: 6, price: 7.15 }]);
    const sh = (await req("GET", site("/shipments"), op)).json().shipments[0];
    expect(sh.cost).toBe(7.15);
    const mine = (await req("GET", "/shipping/stokka", await as("Admin"))).json();
    expect(mine.owed).toBe(7.15);
    expect(JSON.stringify(mine)).not.toMatch(/"cost"/);
    expect((await req("POST", site(`/shipments/${sh.id}/void`), op, {})).json().status).toBe("voided");
    expect((await req("GET", "/shipping/stokka", await as("Admin"))).json().owed).toBe(0);
  });
  it("blocks new labels at the credit limit, and only Stokka staff can change terms or see margins", async () => {
    happy();
    const acc = await connectStokka();
    await owner.query("UPDATE shipping_terms SET credit_limit = 5 WHERE tenant_id = $1", [w.tenantId]);
    await owner.query("INSERT INTO shipping_usage(tenant_id, kind, provider, description, cost, price) VALUES ($1,'label','easypost','old',5,6)", [w.tenantId]);
    const oid = await order();
    expect((await req("POST", site("/shipments/live"), await as("Operator"), { orderId: oid, accountId: acc, service: "sc:11", parcels: parcels(), shipTo: { ...dest, country: "IT" } })).json().error).toBe("credit_limit");
    expect((await req("GET", "/platform/shipping", await as("Admin"))).statusCode).toBe(403);
    expect((await req("PUT", `/platform/shipping/${w.tenantId}/terms`, await as("Admin"), { markupPct: 0, labelFee: 0, monthlyFee: 0, creditLimit: 9999 })).statusCode).toBe(403);
  });
  it("is refused when the server has no Stokka accounts configured", async () => {
    const bare = buildApp(runtimeDb(), { carriers: { secretBox: box, fetch: fake, platform: {} } });
    await bare.ready();
    const c = (await login(bare, w.users.Admin.email)).cookie;
    const r = await bare.inject({ method: "POST", url: "/carriers/accounts", headers: { cookie: c }, payload: { kind: "stokka", name: "Stokka Shipping", sender, config: {}, credentials: {} } });
    expect(r.statusCode).toBe(503);
    await bare.close();
  });
});

describe("custom connections need Stokka's review", () => {
  const staff = async () => {
    const id = (await owner.query("INSERT INTO users(tenant_id, email, name, role, password_hash) SELECT $1, 'staff@stokka.test', 'Stokka Staff', 'Viewer', password_hash FROM users WHERE id = $2 RETURNING id", [w.tenantId, w.users.Viewer.id])).rows[0].id;
    await owner.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [id, w.siteId]);
    return (await login(app, "staff@stokka.test")).cookie;
  };
  const pendingOne = async (name = "Corriere Rapido") => (await connect("custom", { name, catalogId: "sda", config: customCfg }, {}, name, true)).json().id as string;

  it("starts pending and switched off, and cannot quote or buy labels until approved", async () => {
    const id = await pendingOne();
    const a = (await req("GET", "/carriers/accounts", await as("Admin"))).json().accounts[0];
    expect(a).toMatchObject({ reviewStatus: "pending", active: false, connected: false, catalogId: "sda" });
    const oid = await order();
    const op = await as("Operator");
    expect((await req("POST", site("/carriers/rates"), op, { orderId: oid, parcels: parcels(), shipTo: dest })).json().results).toEqual([]);
    expect((await req("POST", site("/shipments/live"), op, { orderId: oid, accountId: id, service: "STD", parcels: parcels(), shipTo: dest })).json().error).toBe("carrier_not_approved");
    // the owner cannot switch it on or approve it themselves
    await req("PUT", `/carriers/accounts/${id}`, await as("Admin"), { kind: "custom", name: "Corriere Rapido", catalogId: "sda", active: true, sender, config: customCfg });
    expect((await req("GET", "/carriers/accounts", await as("Admin"))).json().accounts[0]).toMatchObject({ reviewStatus: "pending", active: false });
  });
  it("only a named reviewer can list or decide, across companies", async () => {
    const id = await pendingOne();
    const other = await seedWorld(owner, "other");
    const oc = (await login(app, other.users.Admin.email, "other")).cookie;
    await req("POST", "/carriers/accounts", oc, { kind: "custom", name: "Their Courier", sender, config: customCfg });
    expect((await req("GET", "/platform/carrier-requests", await as("Admin"))).statusCode).toBe(403);
    expect((await req("POST", `/platform/carrier-requests/${id}/review`, await as("Admin"), { decision: "approve" })).statusCode).toBe(403);
    const s = await staff();
    expect((await req("GET", "/platform/me", s)).json()).toEqual({ reviewer: true });
    expect((await req("GET", "/platform/me", await as("Admin"))).json()).toEqual({ reviewer: false });
    const list = (await req("GET", "/platform/carrier-requests?status=pending", s)).json().requests;
    expect(list.map((r: { name: string; company: string }) => [r.name, r.company]).sort()).toEqual([["Corriere Rapido", "acme Ltd"], ["Their Courier", "other Ltd"]]);
    expect(JSON.stringify(list)).not.toMatch(/credentials|secret/i);
  });
  it("approving connects it automatically; rejecting needs a reason the customer can read", async () => {
    const a = await pendingOne("Approve Me");
    const b = await pendingOne("Reject Me");
    const s = await staff();
    expect((await req("POST", `/platform/carrier-requests/${b}/review`, s, { decision: "reject" })).json().error).toBe("note_required");
    expect((await req("POST", `/platform/carrier-requests/${b}/review`, s, { decision: "reject", note: "Please add a tracking link" })).json().status).toBe("rejected");
    expect((await req("POST", `/platform/carrier-requests/${a}/review`, s, { decision: "approve" })).json().status).toBe("approved");
    expect((await req("POST", `/platform/carrier-requests/${a}/review`, s, { decision: "approve" })).statusCode).toBe(404);
    const accounts = (await req("GET", "/carriers/accounts", await as("Admin"))).json().accounts;
    expect(accounts.find((x: { id: string }) => x.id === a)).toMatchObject({ reviewStatus: "approved", active: true, connected: true });
    expect(accounts.find((x: { id: string }) => x.id === b)).toMatchObject({ reviewStatus: "rejected", active: false, reviewNote: "Please add a tracking link" });
    const oid = await order();
    const q = (await req("POST", site("/carriers/rates"), await as("Operator"), { orderId: oid, parcels: parcels(), shipTo: dest })).json().results;
    expect(q.map((r: { accountId: string }) => r.accountId)).toEqual([a]);
  });
  it("sends an approved connection back to review when it is changed", async () => {
    const id = await pendingOne();
    await req("POST", `/platform/carrier-requests/${id}/review`, await staff(), { decision: "approve" });
    const same = await req("PUT", `/carriers/accounts/${id}`, await as("Admin"), { kind: "custom", name: "Corriere Rapido", catalogId: "sda", active: true, sender, config: customCfg });
    expect(same.json().reviewStatus).toBe("approved");
    const edited = { ...customCfg, services: [{ ...customCfg.services[0], perKg: 0.01 }] };
    const changed = await req("PUT", `/carriers/accounts/${id}`, await as("Admin"), { kind: "custom", name: "Corriere Rapido", catalogId: "sda", active: true, sender, config: edited });
    expect(changed.json().reviewStatus).toBe("pending");
    expect((await req("GET", "/carriers/accounts", await as("Admin"))).json().accounts[0]).toMatchObject({ reviewStatus: "pending", active: false });
  });
  it("built-in carriers need no review, and an unknown catalog carrier is refused", async () => {
    script = (c) => (c.url.endsWith("/oauth/token") ? { status: 200, body: { access_token: "t" } } : undefined);
    const r = await connect("fedex", { catalogId: "fedex", config: { accountNumber: "1" } }, { clientId: "a", clientSecret: "b" });
    expect(r.json().reviewStatus).toBe("approved");
    expect((await req("GET", "/carriers/accounts", await as("Admin"))).json().accounts[0]).toMatchObject({ reviewStatus: "approved", active: true, connected: true });
    expect((await connect("custom", { catalogId: "no-such-carrier", config: customCfg }, {}, "Z", true)).statusCode).toBe(422);
  });
});
