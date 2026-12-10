import { expect, test } from "@playwright/test";
import { watchErrors } from "./helpers";

test("the root is a public presentation of Stokka, not a login redirect", async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("magazzino");
  await expect(page.getByRole("link", { name: "Accedi" }).first()).toHaveAttribute("href", "/login");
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
  for (const p of ["/funzioni", "/settori", "/sicurezza", "/contatti"]) expect(sitemap).toContain(p);
  expect(sitemap).not.toContain("/dashboard");
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /dashboard");
});
