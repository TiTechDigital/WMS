/** Opens the built page in a real browser and uses it like a customer would. Run with: npm run test:browser */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const PREINSTALLED = "/opt/pw-browsers/chromium"; // in cloud sessions; elsewhere Playwright finds its own
const file = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let browser: Browser, page: Page, problems: string[] = [], requests: string[] = [];
beforeAll(async () => { browser = await chromium.launch(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}); });
afterAll(() => browser.close());
beforeEach(async () => {
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })).newPage();
  problems = []; requests = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  page.on("request", (r) => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
  await page.goto("file://" + file("../dist/semaforo.html"));
});
afterEach(async () => { expect(problems).toEqual([]); expect(requests).toEqual([]); await page.context().close(); });

const text = (sel = "main") => page.locator(sel).innerText().then((t) => t.replace(/\u00a0/g, " "));
const upload = (name: string, body: string | Buffer, type = "text/csv") => page.setInputFiles("#file", { name, mimeType: type, buffer: Buffer.from(body as string) });
const excel = async () => { await page.setInputFiles("#file", file("files/gestionale.xlsx")); await page.getByText("Le colonne sono giuste?").waitFor(); };

describe("the traffic light", () => {
  it("answers while the person types", async () => {
    expect(await text(".signal h2")).toMatch(/perdi/);
    expect(await page.locator(".housing.red").count()).toBe(1);
    await page.fill("#check-value", "200"); await page.fill("#check-cost", "120,50");
    expect(await text(".signal h2")).toMatch(/guadagni/);
    expect(await text(".signal")).toContain("+79,50 €");
    await page.fill("#check-value", "");
    expect(await text(".signal h2")).toMatch(/Scrivi/);
  });
  it("its suggestion really works when followed", async () => {
    const amount = (await text(".signal li:first-child")).match(/(\d+) €/)![1]!;
    await page.fill("#check-value", amount); await page.fill("#check-cost", String(Number(amount) * 0.8).replace(".", ","));
    expect(await page.locator(".housing.red").count()).toBe(0);
    await page.fill("#check-value", "60"); await page.fill("#check-cost", "48"); await page.fill("#check-charged", (await text(".signal li:nth-child(2)")).match(/([\d,]+) €/)![1]!);
    expect(await page.locator(".housing.red").count()).toBe(0);
  });
});

describe("a real Excel file", () => {
  it("finds the right sheet and columns, skips the total row, and shows the result", async () => {
    await excel();
    expect(await page.locator("#col-customer option:checked").innerText()).toBe("Ragione sociale");
    expect(await page.locator("#col-amount option:checked").innerText()).toBe("Importo riga");
    expect(await text()).toMatch(/120 ordini pronti su 241 righe/);
    expect(await text()).toMatch(/1 riga di totale ignorata/);
    await page.click("text=Fai i conti");
    await expect.poll(() => text("h1")).toMatch(/ordini su 112 in perdita/); // 8 of the 120 are credit notes
    expect(await text()).toContain("Dal 1 ott 2026 al 29 nov 2026");
  });
  it("treats names as text, on the page and in the file it saves", async () => {
    await excel(); await page.click("text=Fai i conti"); await page.click("nav >> text=Clienti");
    expect(await text("table")).toContain("<img src=x onerror=window.hacked=1>");
    expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
    const [d] = await Promise.all([page.waitForEvent("download"), page.click("text=Scarica per Excel")]);
    const saved = await readFile((await d.path())!, "utf8");
    expect(saved).toContain("'=cmd|");
    expect(saved.split("\r\n")).toHaveLength(5);
  });
  it("changing a cost changes the result, and is remembered next time", async () => {
    await excel(); await page.click("text=Fai i conti"); await page.click("nav >> text=I tuoi costi");
    const before = await text(".live");
    await page.fill("#cost-hourCents", "45,5"); await page.locator("#cost-hourCents").blur();
    expect(await text(".live")).not.toBe(before);
    await page.fill("#cost-moneyPct", "abc"); await page.locator("#cost-moneyPct").blur();
    expect(await page.inputValue("#cost-moneyPct")).toBe("8");
    await page.reload(); await page.click("nav >> text=I tuoi costi");
    expect(await page.inputValue("#cost-hourCents")).toBe("45,5");
  });
  it("a customer who collects the goods no longer pays for the courier", async () => {
    await excel(); await page.click("text=Fai i conti"); await page.click("nav >> text=I tuoi costi");
    await page.selectOption("#own-customer", "Rossi Srl"); await page.locator(".tariff .btn").last().click();
    await page.click("nav >> text=Clienti"); await page.click("table >> text=Rossi Srl");
    expect(await text(".bars")).not.toContain("Corriere");
  });
});

describe("other files", () => {
  it("an old Windows CSV with accents, and no cost column", async () => {
    await upload("vecchio.csv", Buffer.from("Ordine;Data;Cliente;Quantità;Totale\n1;01/12/2026;Caffè Città;2;1.100,50\n2;02/12/2026;Caffè Città;1;20,00", "latin1"));
    await page.getByText("Le colonne sono giuste?").waitFor();
    expect(await text()).toMatch(/0 ordini pronti/);
    expect(await page.locator("text=Fai i conti").isDisabled()).toBe(true);
    await page.fill("#margin", "25"); await page.locator("#margin").blur();
    expect(await text()).toMatch(/2 ordini pronti/);
    await page.click("text=Fai i conti"); await page.click("nav >> text=Clienti");
    expect(await text("table")).toContain("Caffè Città");
  });
  it("a wrong guess can be corrected by hand", async () => {
    await upload("strano.csv", "Num;Chi;Quanto;Speso;Quando\n1;Rossi;100;70;01/12/2026");
    await page.getByText("Le colonne sono giuste?").waitFor();
    expect(await text(".error")).toMatch(/cliente/);
    for (const [id, title] of [["order", "Num"], ["customer", "Chi"], ["amount", "Quanto"], ["cost", "Speso"], ["date", "Quando"]] as const) await page.selectOption(`#col-${id}`, { label: title });
    await page.click("text=Fai i conti");
    await expect.poll(() => text("h1")).toMatch(/Nessun ordine in perdita/);
  });
  it.each([["foto.xls", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), /vecchio file/], ["x.pdf", Buffer.from("%PDF-1.7 x"), /PDF/], ["rotto.xlsx", Buffer.from("PK\u0003\u0004rotto"), /Non riesco ad aprire/], ["vuoto.csv", Buffer.from(""), /vuoto/]])
  ("explains what is wrong with %s", async (name, body, message) => {
    await upload(name, body);
    await expect.poll(() => text(".error")).toMatch(message);
  });
});

describe("every page", () => {
  it.each([[1280, 900], [760, 900], [360, 740]])("fits a screen %i wide and works from the keyboard", async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.click("text=Guarda un esempio");
    for (const v of ["riepilogo", "clienti", "ordini", "prova", "costi", "rapporto", "cliente-0", "cliente-999", "altro"]) {
      await page.evaluate((x) => { location.hash = x; }, v);
      await page.waitForTimeout(30);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), v).toBeLessThanOrEqual(0);
      expect(await page.locator("h1").count(), v).toBe(1);
      expect(await page.evaluate(() => [...document.querySelectorAll("input:not([type=file]),select")].filter((e) => !(e as HTMLInputElement).labels?.length).length), v).toBe(0);
    }
  });
  it("the example does not overwrite the company's own costs", async () => {
    await page.click("nav >> text=I tuoi costi"); await page.fill("#cost-returnCents", "22"); await page.locator("#cost-returnCents").blur();
    await page.click("nav >> text=Inizio"); await page.click("text=Guarda un esempio"); await page.click("nav >> text=I tuoi costi");
    await page.fill("#cost-returnCents", "99"); await page.locator("#cost-returnCents").blur(); await page.click("text=Cambia file"); await page.click("nav >> text=I tuoi costi");
    expect(await page.inputValue("#cost-returnCents")).toBe("22");
  });
});

describe("Posso?", () => {
  const go = async (id: string) => { await page.evaluate((h) => { location.hash = h; }, id); await page.waitForSelector(".signal h2"); };
  beforeEach(async () => { await page.getByRole("button", { name: /esempio/i }).first().click(); await page.click("nav >> text=Posso?"); await page.waitForSelector("#ask-days"); });

  it("answers, and following its suggestion turns the light green", async () => {
    await page.fill("#ask-ordersPerMonth", "60"); await page.fill("#ask-days", "120"); await page.fill("#ask-valueCents", "400"); await page.fill("#ask-costCents", "300");
    expect(await text(".signal h2")).toBe("No, non a 120 giorni");
    expect(await page.locator(".housing.red").count()).toBe(1);
    const way = page.locator(".ways button", { hasText: "Fatti pagare a" });
    await way.click();
    expect(await page.locator(".housing.red").count()).toBe(0);
    expect(Number(await page.inputValue("#ask-days"))).toBeLessThan(120);
    await page.getByRole("button", { name: "Torna ai tuoi numeri" }).click();
    expect(await page.inputValue("#ask-days")).toBe("120");
    expect(await text(".signal h2")).toBe("No, non a 120 giorni");
  });
  it("takes the figures of a customer or an item already there", async () => {
    await page.selectOption("#ask-pick", "Ferramenta Moretti");
    expect(await page.inputValue("#ask-valueCents")).not.toBe("");
    const orders = Number(await page.inputValue("#ask-ordersPerMonth"));
    expect(orders).toBeGreaterThan(5);
    await go("posso-stock");
    await page.selectOption("#ask-pick", "Lucchetto 40 mm");
    expect(Number((await page.inputValue("#ask-usualCents")).replace(",", "."))).toBeGreaterThan(5);
    expect(Number(await page.inputValue("#ask-perMonth"))).toBeGreaterThan(10);
    await page.selectOption("#ask-pick", "");
    expect(await text(".signal h2")).toBe("No: non ne vendi");
  });
  it("keeps what was typed when the person looks elsewhere, and asks for what is missing", async () => {
    await go("posso-sconto"); await page.fill("#ask-pct", "12");
    await go("posso-assumo"); expect(await text(".signal h2")).toMatch(/^(Sì|No)/);
    await go("posso-sconto"); expect(await page.inputValue("#ask-pct")).toBe("12");
    await page.fill("#ask-pct", ""); expect(await text(".signal h2")).toBe("Scrivi: sconto");
  });
  it("without the cash it says so, and taking the figure away asks for it again", async () => {
    await page.fill("#firm-cashCents", ""); await page.keyboard.press("Tab");
    await expect.poll(() => text(".signal h2")).toBe("Conviene, ma non so se hai i soldi");
    await page.getByRole("button", { name: "Scrivi i numeri che mancano" }).click();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("firm-cashCents");
    await page.keyboard.type("-2.500,50"); await page.keyboard.press("Tab");
    await expect.poll(() => text(".checks")).toMatch(/0 € sono tuoi, il resto è fido/);
    expect(await page.inputValue("#firm-cashCents")).toBe("-2500,5");
    expect(await text("#firm")).toMatch(/Scritto da te il \d+ \w+ \d{4}/);
  });
  it.each([360, 768, 1280])("fits a screen %i wide", async (width) => {
    await page.setViewportSize({ width, height: 800 });
    for (const id of ["posso-cliente", "posso-assumo", "posso-sconto", "posso-stock"]) { await go(id); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), id).toBeLessThanOrEqual(0); }
  });
});
