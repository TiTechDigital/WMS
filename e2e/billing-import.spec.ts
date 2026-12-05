import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const csv = (body: string) => ({ name: "p.csv", mimeType: "text/csv", buffer: Buffer.from(body) });
const HEAD = "sku,name,barcode,unitCost,unitPrice,minStock,maxStock,weightKg\n";

test.describe("import, billing, insights", () => {
  test("import: invalid rows are shown and skipped, valid rows create products", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Manager");
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles(csv(`${HEAD}E2E-NEW-1,E2E Widget,12345678,1,2,5,10,0.5\nbad,,abc,-1,x,10,5,1\n`));
    const table = page.getByRole("table", { name: "Import preview" });
    await expect(table.getByText("create", { exact: true })).toBeVisible();
    await expect(table.getByText("invalid", { exact: true })).toBeVisible();
    await expect(table.getByText(/Name is required/)).toBeVisible();
    await page.getByRole("button", { name: /^Import 1 valid row/ }).click();
    await expect(toast(page, "Import applied")).toBeVisible();
    await page.getByRole("navigation").getByRole("link", { name: /Products/ }).first().click();
    await page.getByPlaceholder(/search/i).first().fill("E2E-NEW-1");
    await expect(page.getByText("E2E-NEW-1").first()).toBeVisible();
    errs.expectClean();
  });

  test("import: wrong columns are rejected with a message", async ({ page }) => {
    await signInAs(page, "Manager");
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles(csv("sku,name\nA,B\n"));
    await expect(page.getByRole("alert").filter({ hasText: "Missing columns" })).toBeVisible();
  });

  test("billing: generating gives an invoice or a clear reason (billing maths is covered by unit tests)", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Manager");
    await page.goto("/billing");
    await page.getByLabel("Customer").selectOption({ index: 1 });
    await page.getByLabel("From").fill("2020-01-01");
    await page.getByRole("button", { name: "Generate invoice" }).click();
    const issued = toast(page, /issued/);
    const none = page.getByRole("alert").filter({ hasText: /No shipped, unbilled|period/ });
    await expect(issued.or(none).first()).toBeVisible();
    errs.expectClean();
  });

  test("billing is read-only for people who only look", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/billing");
    await expect(page.getByRole("button", { name: "Generate invoice" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save rate card" })).toBeDisabled();
  });

  test("insights lists alerts that link to the working screen", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/insights");
    const open = page.getByRole("link", { name: /^Open / }).first();
    await expect(open).toBeVisible();
    await open.click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
