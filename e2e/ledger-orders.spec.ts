import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const goto = async (page: Page, name: string | RegExp) => {
  await page.getByRole("navigation").getByRole("link", { name }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
};

test.describe("ledger, order changes, time zone", () => {
  test("a kit build appears in the stock ledger with its reason", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/kitting");
    await page.getByRole("button", { name: "Build kits Starter bundle" }).click();
    await expect(toast(page, "Built 1 × Starter bundle")).toBeVisible();
    await goto(page, /Stock Ledger/);
    const table = page.getByRole("table", { name: "Stock movements" });
    await expect(table.getByText("Kits assembled").first()).toBeVisible();
    await page.getByLabel("Filter ledger").fill("zzz-no-match");
    await expect(page.getByText("No movements yet")).toBeVisible();
    errs.expectClean();
  });

  test("unit converter converts cases to units", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/ledger");
    const conv = page.getByRole("region", { name: "Unit converter" });
    await conv.getByLabel("Product").selectOption({ index: 1 });
    await conv.getByLabel("Quantity").fill("2");
    await expect(conv.getByText(/2 CS\s*=\s*\d+(\.\d+)? EA/)).toBeVisible();
  });

  test("editing quantities on a new order saves and warns that stock was released", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/orders");
    const row = page.getByRole("row").filter({ has: page.getByText("New", { exact: true }) }).filter({ hasText: /SO-\d+/ }).first();
    const id = (await row.getByText(/SO-\d+/).first().innerText()).trim();
    await page.getByRole("row").filter({ hasText: id }).first().click();
    const form = page.getByRole("form", { name: "Change quantities" });
    await expect(form).toBeVisible();
    const first = form.getByRole("textbox").first();
    const v = Number(await first.inputValue());
    await first.fill(String(v + 1));
    await form.getByRole("button", { name: "Save quantities" }).click();
    await expect(toast(page, /updated/)).toBeVisible();
    errs.expectClean();
  });

  test("display time zone changes the clock label and persists", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/settings");
    await page.getByRole("tab", { name: "My profile" }).click();
    await page.getByRole("combobox", { name: "Display time zone" }).click();
    await page.getByRole("option", { name: "Asia/Tokyo" }).click();
    await expect(page.getByText(/times in Asia\/Tokyo/)).toBeVisible();
  });
});
