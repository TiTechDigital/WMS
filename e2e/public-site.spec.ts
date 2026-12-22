import { expect, test } from "@playwright/test";
import { watchErrors } from "./helpers";

test("the root is a public presentation of Stokka, not a login redirect", async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("magazzino");
  await expect(page.getByRole("link", { name: "Accedi" }).first()).toHaveAttribute("href", /\/login$/);
  await expect(page.getByRole("link", { name: "Richiedi una prova" }).first()).toBeVisible();
  errs.expectClean();
});

test("public pages are reachable without a session and the app stays protected", async ({ page }) => {
  for (const [path, heading] of [["/funzioni", /Tutto quello che serve/], ["/settori", /magazzini/], ["/sicurezza", /Sicurezza documentata/], ["/contatti", /Parliamo del tuo magazzino/]] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  }
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
});

test("search engines get a sitemap of the public pages only", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const p of ["/settori", "/contatti"]) expect(sitemap).toContain(p);
  // Canonicalised to the main site, so not listed here.
  for (const p of ["/funzioni", "/sicurezza"]) expect(sitemap).not.toContain(p);
  expect(sitemap).not.toContain("/dashboard");
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /dashboard");
});

test("on a phone the home has a working menu and does not scroll sideways", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errs = watchErrors(page);
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Apri il menu" }).click();
  await expect(page.getByRole("link", { name: "Accedi" }).first()).toBeVisible();
  await page.getByRole("navigation", { name: "Principale (mobile)" }).getByRole("link", { name: "Funzioni" }).click();
  await expect(page).toHaveURL(/\/funzioni$/);
  await expect(page.getByRole("button", { name: "Apri il menu" })).toBeVisible();
  errs.expectClean();
  await ctx.close();
});
