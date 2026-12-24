/** The page as the owner sees it when it is connected to the ERP: real server, real browser. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { ErpOrder } from "../src/prepare.ts";
import { sampleOrders } from "../src/sample.ts";
import { buildApp } from "../server/app.ts";
import { sign } from "../server/auth.ts";
import { openStore, type Store } from "../server/db.ts";

const KEY = "k".repeat(40), PREINSTALLED = "/opt/pw-browsers/chromium", HOUR = 3_600_000;
let browser: Browser, page: Page, store: Store, app: FastifyInstance, url: string, problems: string[];
const erp = async (path: string, body: object) => {
  const text = JSON.stringify(body), time = String(Date.now());
  const r = await fetch(`${url}/erp${path}`, { method: "POST", body: text, headers: { "content-type": "application/json", "x-semaforo-time": time, "x-semaforo-signature": sign(KEY, time, "POST", `/erp${path}`, text) } });
  expect(r.status).toBe(200);
  return r.json() as Promise<any>;
};
const facts = (o: ReturnType<typeof sampleOrders>[number]): ErpOrder => ({ id: o.id, customer: o.customer, date: o.date, lines: o.lines, weightKg: o.weightKg ?? null, chargedCents: o.chargedCents ?? 0, courierCents: o.courierCents ?? null, daysToPay: o.daysToPay ?? null, openSince: null, costMissing: false, isReturn: o.isReturn ?? false });
const enter = async () => page.goto(`${url}/enter?t=${(await erp("/link", { name: "Marco" })).token}`);
const text = (sel = "main") => page.locator(sel).innerText().then((t) => t.replace(/\u00a0/g, " "));

beforeAll(async () => { browser = await chromium.launch(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}); });
afterAll(() => browser.close());
beforeEach(async () => {
  store = openStore(":memory:");
  app = buildApp({ store, key: KEY, page: await readFile(new URL("../dist/semaforo.html", import.meta.url), "utf8"), base: "/semaforo", secure: false, priceCents: 15000 });
  url = `${await app.listen({ port: 0, host: "127.0.0.1" })}/semaforo`;
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.setDefaultTimeout(5000); problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/40[13]|ERR_CONNECTION/.test(m.text())) problems.push(m.text()); });
});
afterEach(async () => { await page.context().close(); await app.close(); store.close(); expect(problems).toEqual([]); });

const fill = async () => {
  const orders = sampleOrders().map(facts), last = Math.max(...orders.map((o) => Date.parse(o.date))), move = Date.now() - 24 * HOUR - last;
  for (const o of orders) o.date = new Date(Date.parse(o.date) + move).toISOString().slice(0, 10);
  // one old order, to give the period something to leave out
  orders.push({ ...orders[0]!, id: "VECCHIO", customer: "Cliente vecchio", date: new Date(Date.now() - 500 * 24 * HOUR).toISOString().slice(0, 10) });
  await erp("/orders", { run: 1, full: true, last: true, orders, removed: [] });
};

it("waits for the first deliveries, then shows them without any file", async () => {
  await enter();
  expect(await text()).toContain("Aspetto le prime consegne");
  await fill();
  await page.reload();
  await expect.poll(() => text("h1")).toMatch(/ordini su \d+ in perdita/);
  expect(await page.locator("#file").count()).toBe(0);
  expect(page.url()).not.toContain("t=");
});

it("a cost the owner changes is kept, and changes the ERP's answer too", async () => {
  await fill(); await enter();
  await page.locator("nav").getByText("I tuoi costi").click();
  const question = { order: { customer: "Nuovo", lines: [{ item: "A", qty: 1, revenueCents: 10000, costCents: 7000 }], weightKg: null, chargedCents: 0 }, detail: false, missing: [] };
  expect((await erp("/check", question)).light).toBe("green");
  await page.locator("#cost-courierCents").fill("40");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await erp("/check", question)).light).toBe("red");
  await page.reload();
  await expect.poll(() => page.locator("#cost-courierCents").inputValue()).toMatch(/^40/);
});

it("the period leaves old orders out, and all of them come back", async () => {
  await fill(); await enter();
  await page.locator("nav").getByText("Clienti").click();
  await expect.poll(() => text()).not.toContain("Cliente vecchio");
  await page.locator("select").first().selectOption({ label: await page.locator("select option").last().innerText() });
  await page.locator("nav").getByText("Clienti").click();
  await expect.poll(() => text()).toContain("Cliente vecchio");
});

it("says it when the session is over, and does not lose the page", async () => {
  await fill(); await enter();
  await page.locator("nav").getByText("I tuoi costi").click();
  await page.context().clearCookies();
  await page.locator("#cost-courierCents").fill("12"); await page.keyboard.press("Tab");
  await expect.poll(() => text("#trouble")).toMatch(/gestionale/);
  await page.reload();
  expect(await text("body")).toMatch(/chiuso/);
});

it("a link opened twice, or by someone else later, shows nothing", async () => {
  await fill();
  const { token } = await erp("/link", { name: "Marco" });
  await page.goto(`${url}/enter?t=${token}`);
  const other = await (await browser.newContext()).newPage();
  await other.goto(`${url}/enter?t=${token}`);
  expect(await other.locator("body").innerText()).not.toMatch(/in perdita/);
  await other.context().close();
});

it.each([360, 768, 1280])("fits a screen %i wide", async (width) => {
  await page.setViewportSize({ width, height: 800 });
  await fill(); await enter();
  for (const hash of ["", "posso", "clienti", "ordini", "prova", "costi"]) {
    await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(80);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), hash).toBeLessThanOrEqual(0);
  }
});

it("offers the real hourly cost and the real picking times, and applies them only when asked", async () => {
  await fill();
  const today = new Date().toISOString().slice(0, 10);
  await erp("/orders", { run: 2, full: false, last: true, removed: [], orders: Array.from({ length: 25 }, (_, i) => ({ id: `T-${i}`, customer: "Misurato", date: today, lines: [{ item: "A", qty: 10, revenueCents: 20000, costCents: 12000 }], pickMinutes: 12 })) });
  await erp("/facts", { hourCents: 2350 });
  await enter();
  await page.locator("nav").getByText("I tuoi costi").click();
  await page.waitForSelector("#cost-hourCents");
  expect(await page.inputValue("#cost-hourCents")).toBe("20");
  expect(await text()).toContain("un'ora di magazzino costa in media 23,50 €");
  expect(await text()).toContain("su 25 ordini misurati il prelievo dura 12 minuti");
  await page.getByText("Dalle buste paga").getByRole("button").click();
  expect(await page.inputValue("#cost-hourCents")).toBe("23,5");
  await page.getByText("Dal magazzino").getByRole("button").click();
  expect(await text()).not.toMatch(/Dalle buste paga|Dal magazzino/);
  expect(await page.inputValue("#cost-minutesPerLine")).not.toBe("1,5");
  await expect.poll(() => store.settings().hourCents).toBe(2350);
  expect((await erp("/check", { order: { customer: "Nuovo", lines: [{ item: "A", qty: 10, revenueCents: 20000, costCents: 12000 }] }, detail: true, missing: [] })).outcome.minutes).toBeCloseTo(8 + 12, 0);
});

it("shows the losses avoided next to the price", async () => {
  await fill(); await enter();
  expect(await text(".avoided")).toMatch(/ancora nessuna[\s\S]*Semaforo costa 150 € al mese/);
  const draft = (cents: number) => ({ customer: "Rossi", lines: [{ item: "A", qty: 1, revenueCents: cents, costCents: Math.round(cents * 0.7) }] });
  await erp("/decision", { ref: "SO-1", from: [], stage: "refused", order: draft(2000) });
  await erp("/decision", { ref: "SO-1", from: [], stage: "accepted", order: draft(30000) });
  await page.reload();
  await expect.poll(() => text(".avoided")).toMatch(/^\d+ € di perdite evitate questo mese\s+1 ordine era in perdita ed è stato corretto prima della conferma\./);
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/v3.png` : undefined, fullPage: true });
  await page.goto(url + "/#costi");
});

it("\"Posso?\" uses the cash and the hours of the other programs, and the owner can overrule them", async () => {
  await fill();
  const on = (n: number) => new Date(Date.now() + n * 24 * HOUR).toISOString().slice(0, 10);
  await erp("/facts", { hourCents: 2000, weekHours: 60, money: { cashCents: 2_000_000, receivable: [{ due: on(25), cents: 900_000 }], payable: [{ due: on(10), cents: 1_200_000 }], lateDays: 0, outgoingsCents: null, supplierDays: 41, stockCents: null } });
  await enter();
  await page.locator("nav").getByText("Posso?").click();
  await expect.poll(() => text("#firm")).toContain("Soldi davvero liberi: 8.000 €");
  expect(await text("#firm")).toMatch(/Dal gestionale[\s\S]*Da TiTech HR/);
  expect(await page.getAttribute("#firm-weekHours", "placeholder")).toBe("60");
  expect(await page.getAttribute("#firm-supplierDays", "placeholder")).toBe("41");
  expect(await text(".checks")).toMatch(/ne hai liberi 8\.000 €/);
  await page.fill("#firm-cashCents", "50000"); await page.keyboard.press("Tab");
  await expect.poll(() => text(".checks")).toMatch(/ne hai liberi 38\.000 €/);
  await expect.poll(() => store.settings().firm.cashCents).toBe(5_000_000);
  await page.reload();
  await expect.poll(() => page.inputValue("#firm-cashCents")).toBe("50000");
  await page.fill("#firm-cashCents", ""); await page.keyboard.press("Tab");
  await expect.poll(() => text("#firm")).toContain("Soldi davvero liberi: 8.000 €");
});

it("shows month by month whether it paid for itself", async () => {
  await fill();
  const month = (n: number) => { const d = new Date(); d.setUTCDate(15); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
  for (const [ref, when, loss] of [["A", month(3), 20000], ["B", month(1), 5000]] as const) { store.written(ref, [], {}, true, Date.now()); store.accepted(ref, when, -loss, 100); }
  await enter();
  await page.getByText("Si paga da solo?").click();
  expect((await text(".avoided tbody")).split("\n").map((l) => l.split("\t").at(-1))).toEqual(["In corso", "Non si è ripagato", "Non si è ripagato", "Si è ripagato"]);
});
