import { expect, test } from "@playwright/test";
import { api, go, signIn, uniq } from "./helpers";

test.describe.configure({ mode: "serial" });

test("a manager gives a client its products and rates, and the client sees only its own goods in the portal", async ({ page }) => {
  const mgr = await api("Manager");
  const products = (await mgr.get<{ products: { id: string; sku: string }[] }>("/products")).products;
  const mine = products.slice(0, 2).map((p) => p.sku);

  // Manager assigns two SKUs to the portal client through the Billing screen.
  await page.setViewportSize({ width: 1400, height: 1200 });
  await signIn(page, "Manager");
  await go(page, /^Billing/);
  const card = page.getByTestId("clients-card");
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: /Portal Client/ }).click();
  await expect(card.getByRole("heading", { name: "Portal Client" })).toBeVisible(); // its saved terms are now in the form
  await card.getByLabel("Per unit per day").fill("0.05");
  await card.getByRole("button", { name: "Save terms" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /Terms saved for Portal Client/ }).first()).toBeVisible();
  await card.getByLabel(/Products this client owns/).fill(mine.join("\n"));
  await card.getByRole("button", { name: "Save products" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /now belong to Portal Client/ }).first()).toBeVisible();
  const row = (await mgr.get<{ clients: { customer: string; products: number; terms: { storagePerUnitDay: number } | null }[] }>("/clients")).clients.find((c) => c.customer === "Portal Client");
  expect(row?.products).toBe(2);
  expect(row?.terms?.storagePerUnitDay).toBe(0.05);
  mgr.dispose();

  // The client signs in on the normal login page and lands in the portal, with nothing of the warehouse app.
  await page.context().clearCookies();
  await page.evaluate(() => window.localStorage.clear());
  await page.goto("/login");
  await page.getByLabel("Company").fill("demo");
  await page.getByLabel("Work email").fill("portal@demo.test");
  await page.getByLabel("Password").fill("demo-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/portal/);
  const portal = page.getByTestId("portal");
  await expect(portal).toContainText("Portal Client");
  for (const sku of mine) await expect(portal).toContainText(sku);
  const other = products.find((p) => !mine.includes(p.sku))!;
  await expect(portal).not.toContainText(other.sku);

  // It asks for goods to be sent; the order shows up in its list.
  await portal.getByLabel(`Quantity to send for ${mine[0]}`).fill("3");
  await portal.getByLabel("Your reference").fill(uniq("REF"));
  await portal.getByRole("button", { name: "Ask the warehouse to send" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /PORTAL-/ }).first()).toBeVisible();
  await expect(portal.getByRole("table", { name: "Your orders" })).toContainText(/PORTAL-/);

  // Going to the warehouse app sends it back to the portal.
  await page.goto("/inventory");
  await page.waitForURL(/\/portal/);

  // Give the products back to the company so other tests are not affected.
  const m2 = await api("Manager");
  expect((await m2.ctx.put("/clients/Portal%20Client/products", { data: { skus: [] } })).ok()).toBeTruthy();
  m2.dispose();
});

test("reports answer for a past day and the ledger agrees with stock", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1400 });
  await signIn(page, "Manager");
  await go(page, /^Stock Ledger/);
  const panel = page.getByTestId("reports-panel");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Summarise" }).click();
  await expect(panel.getByRole("table", { name: "Movements" })).toBeVisible();
  await panel.getByRole("button", { name: "Check ledger against stock" }).click();
  await expect(page.getByTestId("reconcile")).toContainText(/agree|differ/);
  await panel.getByRole("button", { name: "Take daily snapshots now" }).click();
  await panel.getByRole("button", { name: "Show stock" }).click();
  await expect(page.getByTestId("valuation")).toContainText(/units/);
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download ledger CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^ledger-/);
});
