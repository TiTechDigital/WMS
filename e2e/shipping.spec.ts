import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test.describe("shipping", () => {
  test("rate, buy labels, download ZPL, void", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/shipping");
    const rate = page.getByRole("button", { name: /^Rate & label SO-/ }).first();
    await expect(rate, "seed should include orders in packing").toBeVisible();
    const id = (await rate.getAttribute("aria-label"))!.replace("Rate & label ", "");
    await rate.click();
    await expect(page.getByRole("region", { name: `Shipping plan for ${id}` })).toBeVisible();
    await expect(page.getByText("Cheapest")).toBeVisible();
    await page.getByRole("button", { name: /^Buy .* label$/ }).first().click();
    await expect(toast(page, `Labels created for ${id}`)).toBeVisible();

    await page.getByRole("tab", { name: "Shipments" }).click();
    await expect(page.getByRole("img", { name: /^Barcode / }).first()).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^Download ZPL/ }).first().click()]);
    expect(dl.suggestedFilename()).toMatch(/\.zpl$/);
    await page.getByRole("tab", { name: "Manifests" }).click();
    await expect(page.getByRole("button", { name: /^Download .* manifest$/ }).first()).toBeVisible();
    await page.getByRole("tab", { name: "Shipments" }).click();
    await page.getByRole("button", { name: /^Void SHP/ }).first().click();
    await expect(toast(page, /voided/)).toBeVisible();
    errs.expectClean();
  });

  test("viewers cannot buy labels", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/shipping");
    await page.getByRole("button", { name: /^Rate & label SO-/ }).first().click();
    await expect(page.getByRole("button", { name: /^Buy .* label$/ }).first()).toBeDisabled();
  });
});
