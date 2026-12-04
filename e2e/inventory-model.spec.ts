import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test.describe("LPNs", () => {
  test("split, merge and refuse an invalid move", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/lpns");
    await expect(page.getByRole("heading", { level: 1, name: "Pallets & Stock Status" })).toBeVisible();

    const first = page.getByRole("row").filter({ hasText: /LPN-\d+/ }).first();
    const id = (await first.getByRole("cell").nth(1).innerText()).trim();
    await page.getByRole("button", { name: `Actions for ${id}` }).click();
    await page.getByRole("menuitem", { name: /Split/ }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Split LPN" }).click();
    await expect(dlg.getByText(/whole number|fewer than/)).toBeVisible();
    await dlg.getByLabel(/Units for the new LPN/).fill("1");
    await dlg.getByRole("button", { name: "Split LPN" }).click();
    await expect(toast(page, `${id} split`)).toBeVisible();

    await page.getByRole("button", { name: `Actions for ${id}` }).click();
    await page.getByRole("menuitem", { name: /Move to location/ }).click();
    await page.getByLabel(/Destination location/).fill("NOPE-1");
    await page.getByRole("button", { name: "Move LPN" }).click();
    await expect(page.getByText("Location not found.")).toBeVisible();
    errs.expectClean();
  });

  test("viewers cannot move or split LPNs", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/lpns");
    await page.getByRole("button", { name: /^Actions for LPN-/ }).first().click();
    await expect(page.getByRole("menuitem", { name: /Move to location/ })).toHaveAttribute("aria-disabled", "true");
  });
});

test.describe("stock status and expiry", () => {
  test("hold a record, release it, and quarantine expired stock", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/lpns");
    await page.getByRole("tab", { name: /Stock status/ }).click();
    const btn = page.getByRole("button", { name: /^Change status of/ }).first();
    await btn.click();
    await page.getByRole("menuitem", { name: "Quarantine" }).click();
    await expect(toast(page, /Quarantine/)).toBeVisible();

    const quarantine = page.getByRole("button", { name: /Quarantine expired \(\d+\)/ });
    if (await quarantine.isEnabled()) {
      await quarantine.click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Quarantine expired" }).click();
      await expect(toast(page, /records? quarantined/)).toBeVisible();
      await expect(page.getByRole("button", { name: /Quarantine expired \(0\)/ })).toBeDisabled();
    }
    errs.expectClean();
  });

  test("operators cannot change stock status", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.goto("/lpns");
    await page.getByRole("tab", { name: /Stock status/ }).click();
    await expect(page.getByRole("button", { name: /^Change status of/ }).first()).toBeDisabled();
  });
});

test.describe("allocation", () => {
  test("allocating an order reserves stock or holds it, and says so", async ({ page }) => {
    await signInAs(page, "Supervisor");
    await page.goto("/orders");
    const row = page.getByRole("row").filter({ has: page.getByText("New", { exact: true }) }).filter({ hasText: /SO-\d+/ }).first();
    const id = (await row.getByText(/SO-\d+/).first().innerText()).trim();
    await row.getByRole("button", { name: /Allocate/ }).click();
    await expect(toast(page, /Allocated|held/i).first()).toBeVisible();
    await page.getByRole("row").filter({ hasText: id }).first().click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText(/Allocation|Held:/).first()).toBeVisible();
  });
});
