import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/engine.ts";
import { checkOrder, paymentDays, prepare, type ErpOrder } from "../src/prepare.ts";
import { buildApp, monthsBefore } from "../server/app.ts";
import { sign } from "../server/auth.ts";
import { backup } from "../server/backup.ts";
import { openStore, type Store } from "../server/db.ts";

let now = Date.parse("2026-12-22T09:00:00Z");
const KEY = "k".repeat(40), PAGE = '<!DOCTYPE html><html lang="it"><style>a{}</style><script>1</script></html>', TODAY = "2026-12-22";
let store: Store, app: FastifyInstance;
beforeEach(() => { now = Date.parse("2026-12-22T09:00:00Z"); store = openStore(":memory:"); app = buildApp({ store, key: KEY, page: PAGE, base: "/semaforo", today: () => TODAY, clock: () => now, priceCents: 15000 }); });
afterEach(async () => { await app.close(); store.close(); });

const order = (id: string, extra: Partial<ErpOrder> = {}): ErpOrder => ({ id, customer: "Rossi", date: "2026-12-01", lines: [{ item: "A", qty: 2, revenueCents: 6000, costCents: 4800 }], weightKg: 4, chargedCents: 0, courierCents: null, daysToPay: 30, openSince: null, costMissing: false, isReturn: false, ...extra });
const erp = (path: string, body: object, change: { key?: string; time?: number; body?: string } = {}) => {
  const text = JSON.stringify(body), time = String(change.time ?? Date.now());
  return app.inject({ method: "POST", url: `/semaforo/erp${path}`, payload: change.body ?? text, headers: { "content-type": "application/json", "x-semaforo-time": time, "x-semaforo-signature": sign(change.key ?? KEY, time, "POST", `/erp${path}`, text) } });
};
const push = (orders: ErpOrder[], x: Partial<{ run: number; full: boolean; last: boolean; removed: string[] }> = {}) => erp("/orders", { run: 1, full: false, last: true, orders, removed: [], ...x });
const open = async () => {
  const { token } = (await erp("/link", { name: "Marco" })).json() as { token: string };
  const r = await app.inject({ url: `/semaforo/enter?t=${token}` });
  return { token, r, cookie: String(r.headers["set-cookie"]).split(";")[0]! };
};

describe("who may call", () => {
  it("only the ERP with the right key, the right body and the right time", async () => {
    expect((await erp("/status", {})).statusCode).toBe(200);
    expect((await erp("/status", {}, { key: "x".repeat(40) })).statusCode).toBe(401);
    expect((await erp("/status", {}, { time: Date.now() - 6 * 60_000 })).statusCode).toBe(401);
    expect((await erp("/status", {}, { body: '{"a":1}' })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/semaforo/erp/status", payload: {} })).statusCode).toBe(401);
  });
  it("looks at the signature before it reads what a stranger sent", async () => {
    const send = (payload: string, headers: Record<string, string>) => app.inject({ method: "POST", url: "/semaforo/erp/orders", payload, headers: { "content-type": "application/json", ...headers } });
    const plausible = { "x-semaforo-time": String(Date.now()), "x-semaforo-signature": "a".repeat(64) };
    for (const headers of [{}, plausible]) {
      const r = await send("{ not json", headers);
      expect([r.statusCode, r.json().error]).toEqual([401, "Chiave non valida, oppure orologio del server sbagliato."]);
    }
    expect((await app.inject({ method: "POST", url: "/semaforo/erp/week", headers: plausible })).statusCode).toBe(401); // no body at all
    expect((await app.inject({ method: "POST", url: "/semaforo/erp/week", payload: "a=1", headers: { ...plausible, "content-type": "application/x-www-form-urlencoded" } })).statusCode).toBeGreaterThanOrEqual(400);
    expect(store.count()).toBe(0);
    expect((await erp("/orders", {}, { body: "{ not json" })).statusCode).toBe(401);
  });

  it("the page may send only small things, the ERP large ones", async () => {
    const { cookie } = await open();
    expect((await app.inject({ method: "PUT", url: "/semaforo/api/settings", payload: { x: "y".repeat(70_000) }, headers: { cookie } })).statusCode).toBe(413);
    expect((await push(Array.from({ length: 900 }, (_, i) => order(`B-${i}`)))).json().saved).toBe(900);
  });

  it("a signature for one address does not open another", async () => {
    const time = String(Date.now()), body = '{"name":"x"}';
    const r = await app.inject({ method: "POST", url: "/semaforo/erp/link", payload: body, headers: { "content-type": "application/json", "x-semaforo-time": time, "x-semaforo-signature": sign(KEY, time, "POST", "/erp/status", body) } });
    expect(r.statusCode).toBe(401);
  });
  it("refuses to start with a short key", () => expect(() => buildApp({ store, key: "short", page: PAGE })).toThrow(/32/));
  it("the page needs a link from the ERP, which works once", async () => {
    expect((await app.inject({ url: "/semaforo/" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/semaforo/api/data" })).statusCode).toBe(401);
    const { token, r, cookie } = await open();
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe("/semaforo/");
    expect(r.headers["set-cookie"]).toMatch(/HttpOnly; SameSite=Lax; Secure/);
    const page = await app.inject({ url: "/semaforo/", headers: { cookie } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("data-live");
    expect((await app.inject({ url: `/semaforo/enter?t=${token}` })).statusCode).toBe(401);
    expect((await app.inject({ url: "/semaforo/enter?t=a&t=b" })).statusCode).toBeGreaterThanOrEqual(400);
  });
  it("links and sessions expire, and leaving closes the session", async () => {
    const { token } = (await erp("/link", { name: "Marco" })).json() as { token: string };
    store.db.exec("UPDATE links SET expires=1");
    expect((await app.inject({ url: `/semaforo/enter?t=${token}` })).statusCode).toBe(401);
    const a = await open();
    expect((await app.inject({ method: "POST", url: "/semaforo/api/leave", headers: { cookie: a.cookie } })).statusCode).toBe(200);
    expect((await app.inject({ url: "/semaforo/api/data", headers: { cookie: a.cookie } })).statusCode).toBe(401);
    const b = await open();
    store.db.exec("UPDATE sessions SET expires=1");
    expect((await app.inject({ url: "/semaforo/api/data", headers: { cookie: b.cookie } })).statusCode).toBe(401);
  });
  it("keeps no usable secret on disk", async () => {
    const { token, cookie } = await open();
    const rows = JSON.stringify([store.db.prepare("SELECT * FROM sessions").all(), store.db.prepare("SELECT * FROM links").all()]);
    expect(rows).not.toContain(token);
    expect(rows).not.toContain(cookie.split("=")[1]);
  });
  it("adds the final slash the page needs", async () => {
    const r = await app.inject({ url: "/semaforo" });
    expect([r.statusCode, r.headers.location]).toEqual([308, "/semaforo/"]);
  });
  it("locks the page down", async () => {
    const h = (await app.inject({ url: "/semaforo/" })).headers;
    expect(h["content-security-policy"]).toMatch(/default-src 'none'; script-src 'sha256-/);
    expect(h["content-security-policy"]).not.toContain("unsafe");
    expect(h["cache-control"]).toBe("no-store");
  });
});

describe("orders from the ERP", () => {
  it("adds, updates, removes, and tells how many there are", async () => {
    await push([order("1"), order("2")]);
    expect((await push([order("2", { customer: "Verdi" })], { removed: ["1"] })).json()).toMatchObject({ saved: 1, total: 1 });
    expect(store.orders()[0]!.customer).toBe("Verdi");
  });
  it("a full copy in pages drops what no longer exists, but only at the end", async () => {
    await push([order("old")]);
    await push([order("1")], { run: 2, full: true, last: false });
    expect(store.count()).toBe(2);
    expect((await push([order("2")], { run: 2, full: true })).json()).toMatchObject({ dropped: 1, total: 2 });
    expect(store.orders().map((o) => o.id)).toEqual(["1", "2"]);
  });
  it("forgets orders older than two years", async () => {
    await push([order("1", { date: "2024-12-01" }), order("2", { date: "2024-12-23" })]);
    expect(store.orders().map((o) => o.id)).toEqual(["2"]);
    expect(monthsBefore("2026-12-22", 24)).toBe("2024-12-22");
  });
  it.each([[{ customer: "" }], [{ date: "22/12/2026" }], [{ lines: [{ item: "A", qty: -1, revenueCents: 1, costCents: 1 }] }], [{ lines: [{ item: "A", qty: 1, revenueCents: 1.5, costCents: 1 }] }], [{ extra: 1 }]])
  ("refuses a badly made order: %j, and saves none of the page", async (bad) => {
    expect((await push([order("ok"), order("1", bad as Partial<ErpOrder>)])).statusCode).toBe(400);
    expect(store.count()).toBe(0);
  });
});

describe("the answer for an order being written", () => {
  const draft = { customer: "Rossi", lines: order("1").lines, weightKg: 4, chargedCents: 0 };
  it("gives colour and advice; figures only to those who may see them", async () => {
    const plain = (await erp("/check", { order: draft, detail: false, missing: [] })).json();
    expect(plain).toMatchObject({ light: "red", title: "Questo ordine è in perdita" });
    expect(plain.advice.length).toBeGreaterThan(0);
    expect(plain).not.toHaveProperty("outcome");
    expect(plain).not.toHaveProperty("result");
    const full = (await erp("/check", { order: draft, detail: true, missing: [] })).json();
    expect(full.title).toMatch(/perdi/);
    expect(full.outcome.goods).toBe(1200);
  });
  it("uses the customer's own payment habits and returns", async () => {
    const before = (await erp("/check", { order: draft, detail: true, missing: [] })).json().outcome;
    await push([...Array.from({ length: 5 }, (_, i) => order(`${i}`, { daysToPay: 120 })), order("r", { isReturn: true, daysToPay: null })]);
    const after = (await erp("/check", { order: draft, detail: true, missing: [] })).json().outcome;
    expect(after.money).toBeGreaterThan(before.money);
    expect(after.returns).toBe(DEFAULTS.returnCents / 5);
  });
  it("does not guess when a cost is missing", async () => {
    expect((await erp("/check", { order: draft, detail: true, missing: ["VITE", "DADO"] })).json()).toEqual({ light: "unknown", title: "Non posso dire se conviene", advice: ["Manca il costo di VITE, DADO."] });
  });
  it("follows the costs the owner sets", async () => {
    const { cookie } = await open();
    const r = await app.inject({ method: "PUT", url: "/semaforo/api/settings", headers: { cookie }, payload: { ...DEFAULTS, courierCents: 100, hourCents: "x" } });
    expect(r.json()).toMatchObject({ courierCents: 100, hourCents: DEFAULTS.hourCents });
    expect((await erp("/check", { order: draft, detail: false, missing: [] })).json().light).toBe("green");
  });
});

describe("days to be paid", () => {
  it("average of what was paid, and longer for a bill open for longer than that", () => {
    const list = [order("1", { daysToPay: 30 }), order("2", { daysToPay: 50 })], open = (since: string) => order("3", { daysToPay: null, openSince: since });
    expect(paymentDays(list, TODAY)).toBe(40);
    expect(paymentDays([...list, open("2026-12-12")], TODAY)).toBe(40);
    expect(paymentDays([...list, open("2026-08-24")], TODAY)).toBe(67); // open for 120 days
    expect(paymentDays([open("2026-08-24")], TODAY)).toBeNull();
    expect(prepare([...list, open("2026-08-24")], TODAY).orders[2]!.daysToPay).toBe(120);
  });
  it("leaves out orders with no cost and says how many", () => {
    const r = prepare([order("1"), order("2", { costMissing: true })], TODAY);
    expect(r.withoutCost).toBe(1);
    expect(r.orders).toHaveLength(1);
    expect(r.orders[0]).not.toHaveProperty("costMissing");
  });
  it("an answer never depends on the order the history arrives in", () => {
    const h = [order("1", { daysToPay: 10 }), order("2", { daysToPay: 90 })];
    expect(checkOrder(order("x", { daysToPay: null }), h, DEFAULTS, TODAY, true)).toEqual(checkOrder(order("x", { daysToPay: null }), [...h].reverse(), DEFAULTS, TODAY, true));
  });
});

it("the file survives a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "semaforo-")), path = join(dir, "sub", "a.db");
  let s = openStore(path);
  s.saveOrders([order("1")], [], 1); s.saveSettings({ ...DEFAULTS, hourCents: 3000 }); s.close();
  s = openStore(path);
  expect(s.count()).toBe(1);
  expect(s.settings().hourCents).toBe(3000);
  s.close(); rmSync(dir, { recursive: true });
});

describe("losses avoided", () => {
  const MIN = 60_000, draft = (revenue: number) => ({ customer: "Rossi", lines: [{ item: "A", qty: 2, revenueCents: revenue, costCents: Math.round(revenue * 0.7) }], weightKg: null, chargedCents: 0 });
  const RED = draft(3000), GREEN = draft(20000);
  const decide = async (ref: string, stage: string, order: object | null, from: string[] = []) => expect((await erp("/decision", { ref, stage, order, from })).statusCode).toBe(200);
  const avoided = () => store.avoided();

  it("counts an order that was refused at the last question and then corrected, only up to zero", async () => {
    await decide("SO-1", "written", RED); await decide("SO-1", "refused", RED); await decide("SO-1", "written", GREEN); await decide("SO-1", "accepted", GREEN);
    const loss = -checkOrder({ id: "", date: TODAY, ...RED }, [], store.settings(), TODAY, true).result;
    expect(loss).toBeGreaterThan(0);
    expect(avoided()).toEqual([{ month: "2026-12", orders: 1, cents: loss }]);
  });
  it("does not count an order that was only half written", async () => {
    await decide("SO-1", "written", RED); now += 5 * MIN; await decide("SO-1", "written", GREEN); now += 60 * MIN; await decide("SO-1", "accepted", GREEN);
    expect(avoided()).toEqual([]);
  });
  it("counts a red order that stood for a while before it was corrected", async () => {
    await decide("SO-1", "written", RED); now += 20 * MIN; await decide("SO-1", "written", GREEN); await decide("SO-1", "accepted", GREEN);
    expect(avoided()).toHaveLength(1);
  });
  it("counts nothing for a loss accepted as it was, a cancelled order, or one never confirmed", async () => {
    await decide("A", "written", RED); await decide("A", "refused", RED); await decide("A", "accepted", RED);
    await decide("B", "refused", RED); await decide("B", "accepted", GREEN); await decide("B", "cancelled", null);
    await decide("C", "refused", RED);
    expect(avoided()).toEqual([]);
  });
  it("an order made from a quotation goes on from it, and the quotation counts once", async () => {
    await decide("Q-1", "written", RED); now += 60 * MIN;
    await decide("SO-1", "written", GREEN, ["Q-1"]); await decide("SO-1", "accepted", GREEN);
    await decide("SO-2", "written", GREEN, ["Q-1"]); await decide("SO-2", "accepted", GREEN);
    expect(avoided()[0]!.orders).toBe(1);
  });
  it("sending the same news twice changes nothing", async () => {
    for (let i = 0; i < 2; i++) { await decide("SO-1", "refused", RED); await decide("SO-1", "accepted", GREEN); }
    expect(avoided()[0]!.orders).toBe(1);
  });
  it("cheaper settings in between are not an avoided loss", async () => {
    await decide("SO-1", "refused", RED); store.saveSettings({ ...DEFAULTS, courierCents: 0, minutesPerOrder: 0 }); await decide("SO-1", "accepted", RED);
    expect(avoided()).toEqual([]);
  });
});

describe("the owner's page also gets", () => {
  it("the hourly cost from HR, the price and the losses avoided", async () => {
    await erp("/facts", { hourCents: 2150 });
    expect((await erp("/facts", { hourCents: 5 })).statusCode).toBe(400);
    const { cookie } = await open(), d = (await app.inject({ url: "/semaforo/api/data", headers: { cookie } })).json();
    expect(d).toMatchObject({ hourCents: 2150, priceCents: 15000, avoided: [] });
    await erp("/facts", { hourCents: null });
    expect((await app.inject({ url: "/semaforo/api/data", headers: { cookie } })).json().hourCents).toBeNull();
  });
  it("cash and hours for \"Posso?\", each kept until a new one arrives", async () => {
    const money = { cashCents: -1200, receivable: [{ due: "2027-01-10", cents: 5000 }], payable: [], lateDays: 6.5, outgoingsCents: 900000, supplierDays: 48, stockCents: null };
    const facts = async () => (await app.inject({ url: "/semaforo/api/data", headers: { cookie } })).json();
    const { cookie } = await open();
    expect(await facts()).toMatchObject({ facts: { weekHours: null, money: null }, guarantee: false });
    expect((await erp("/facts", { money })).statusCode).toBe(200);
    await erp("/facts", { hourCents: 2150, weekHours: 96.5 });
    expect(await facts()).toMatchObject({ hourCents: 2150, facts: { weekHours: 96.5, money } });
    await erp("/facts", { money: null });
    expect((await facts()).facts).toEqual({ weekHours: 96.5, money: null });
    for (const bad of [{}, { settings: {} }, { money: { ...money, iban: "x" } }, { money: { ...money, cashCents: "1" } }, { weekHours: -1 }]) expect((await erp("/facts", bad)).statusCode, JSON.stringify(bad)).toBe(400);
  });
  it("and the ERP gets the Monday message", async () => {
    expect((await erp("/week", {})).json()).toEqual({ summary: null });
    await push([order("DN-1", { date: "2026-12-15", lines: [{ item: "A", qty: 1, revenueCents: 2000, costCents: 1500 }] }), order("DN-2", { date: "2026-12-16", customer: "Verdi", lines: [{ item: "A", qty: 1, revenueCents: 90000, costCents: 50000 }] })]);
    const { summary } = (await erp("/week", {})).json();
    expect(summary).toMatchObject({ from: "2026-12-14", to: "2026-12-20" });
    expect(summary.subject).toBe("Semaforo: 1 ordine in perdita la settimana scorsa");
    expect(summary.customers.map((c: { name: string }) => c.name)).toEqual(["Rossi"]);
  });
});

describe("backup", () => {
  it("copies everything while the service runs, keeps the newest copies, and touches nothing else in the folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "semaforo-")), file = join(dir, "live.db"), to = join(dir, "copies");
    try {
      const live = openStore(file);
      live.saveOrders([order("DN-1"), order("DN-2")], [], 1);
      live.saveSettings({ ...DEFAULTS, hourCents: 2350 });
      const made = [1, 2, 3, 4].map((d) => backup(file, to, 3, new Date(`2026-12-0${d}T02:00:00Z`)));
      writeFileSync(join(to, "notes.txt"), "mine");
      made.push(backup(file, to, 3, new Date("2026-12-05T02:00:00Z")));
      expect(readdirSync(to).sort()).toEqual(["notes.txt", "semaforo-2026-12-03-02-00-00.db", "semaforo-2026-12-04-02-00-00.db", "semaforo-2026-12-05-02-00-00.db"]);
      live.saveOrders([], ["DN-1"], 2);
      const again = openStore(made.at(-1)!);
      expect([again.count(), again.settings().hourCents, live.count()]).toEqual([2, 2350, 1]);
      again.close(); live.close();
      expect(() => backup(join(dir, "missing.db"), to)).toThrow();
      expect(readdirSync(to).filter((f) => f.endsWith(".part"))).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
