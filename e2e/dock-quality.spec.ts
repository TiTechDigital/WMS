import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test.describe("kitting, quality, dock", () => {
  test("build kits updates kit stock", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/kitting");
    await page.getByRole("button", { name: "Build kits Starter bundle" }).click();
    await expect(toast(page, "Built 1 × Starter bundle")).toBeVisible();
    await expect(page.getByRole("table", { name: "Kit build history" })).toBeVisible();
    errs.expectClean();
  });

  test("inspection: fail with defects puts stock on hold", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/quality");
    await page.getByRole("button", { name: /^Inspect / }).first().click();
    await expect(toast(page, /^QC-\d+ opened/)).toBeVisible();
    const row = page.getByRole("table", { name: "Inspections" }).getByRole("row").nth(1);
    await row.getByLabel(/^Critical defect/).check();
    await row.getByRole("button", { name: /^Record result/ }).click();
    await expect(row.getByText("failed")).toBeVisible();
    await expect(row.getByText("reject")).toBeVisible();
    errs.expectClean();
  });

  test("dock: a read-only role cannot book", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/dock");
    await expect(page.getByRole("button", { name: "Book appointment" })).toBeDisabled();
  });

  test("dock: double booking is blocked with a reason", async ({ page }) => {
    await signInAs(page, "Supervisor");
    await page.goto("/dock");
    await page.getByLabel("Carrier").fill("ACME");
    const door = page.getByLabel("Door");
    await door.selectOption({ index: 1 });
    await page.getByRole("button", { name: "Book appointment" }).click();
    await expect(toast(page, "Appointment booked")).toBeVisible();
    await page.getByLabel("Carrier").fill("ACME2");
    await door.selectOption({ index: 1 });
    await page.getByRole("button", { name: "Book appointment" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /already booked/ })).toBeVisible();
  });
});
