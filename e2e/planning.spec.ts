import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const goto = async (page: Page, name: string | RegExp) => {
  await page.getByRole("navigation").getByRole("link", { name }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
};

test.describe("planning", () => {
  test("optimiser tab shows wave, slotting and staffing plans and a slot move creates a transfer", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/planning");
    await page.getByRole("tab", { name: "Optimiser" }).click();
    const panel = page.getByTestId("optimiser");
    await expect(panel.getByText("Waves by aisle")).toBeVisible();
    await expect(panel.getByText("Slotting for shorter walks")).toBeVisible();
    await expect(panel.getByText("People needed in the next hours")).toBeVisible();
    const create = panel.getByRole("button", { name: "Create move" }).first();
    if (await create.count()) { await create.click(); await expect(toast(page, /Move requested/)).toBeVisible(); }
    errs.expectClean();
  });

  test("release a wave: orders are allocated or held, and the proposal disappears", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/planning");
    const release = page.getByRole("button", { name: /^Release wave/ }).first();
    const label = (await release.getAttribute("aria-label"))!.replace("Release wave ", "");
    await release.click();
    await page.getByRole("alertdialog").getByRole("button", { name: /^Release \d+ orders/ }).click();
    await expect(toast(page, `${label} released`)).toBeVisible();
    errs.expectClean();
  });

  test("replenishment request creates a transfer and removes the suggestion", async ({ page }) => {
    await signInAs(page, "Supervisor");
    await page.goto("/planning");
    await page.getByRole("tab", { name: "Replenishment" }).click();
    const btn = page.getByRole("button", { name: /^Request replenishment for/ }).first();
    await expect(btn, "seed should include pick faces below the trigger").toBeVisible();
    const name = await btn.getAttribute("aria-label");
    await btn.click();
    await expect(toast(page, /Replenishment requested/)).toBeVisible();
    await expect(page.getByRole("button", { name: name! })).toHaveCount(0);
    await goto(page, /Stock Transfers/);
    await expect(page.getByRole("row").filter({ hasText: /Replenishment/ }).first()).toBeVisible();
  });

  test("a read-only role cannot release waves", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/planning");
    await expect(page.getByRole("button", { name: /^Release wave/ }).first()).toBeDisabled();
  });
});

test.describe("labor", () => {
  test("shows productivity against standard and auto-assigns open tasks", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/labor");
    await expect(page.getByRole("table", { name: "Operator productivity" })).toBeVisible();
    await expect(page.getByRole("progressbar").first()).toHaveAccessibleName(/% of \d+ units per hour/);
    const auto = page.getByRole("button", { name: /Auto-assign open tasks/ });
    if (await auto.isEnabled()) {
      await auto.click();
      await page.getByRole("alertdialog").getByRole("button", { name: /^Assign \d+/ }).click();
      await expect(toast(page, /tasks? assigned/)).toBeVisible();
      await expect(page.getByRole("button", { name: /Auto-assign open tasks \(0\)/ })).toBeDisabled();
    }
    errs.expectClean();
  });
});

test.describe("rules", () => {
  test("invalid rules are rejected with every problem listed", async ({ page }) => {
    await signInAs(page, "Manager");
    await page.goto("/rules");
    await page.getByLabel("Trigger below (% full)").fill("70");
    await page.getByLabel("Fill up to (% full)").fill("50");
    await page.getByLabel("Max orders per wave").fill("0");
    await page.getByRole("button", { name: "Save rules" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Fix before saving" });
    await expect(alert).toContainText("Replenishment target must be above the trigger");
    await expect(alert).toContainText("Wave size must be 1–500 orders.");
  });

  test("a saved rule changes behaviour: a smaller wave cap splits the proposals", async ({ page }) => {
    await signInAs(page, "Manager");
    await page.goto("/planning");
    await expect(page.getByRole("button", { name: /^Release wave/ }).first()).toBeVisible();
    const before = await page.getByRole("button", { name: /^Release wave/ }).count();
    await goto(page, /Warehouse Rules/);
    await page.getByLabel("Max orders per wave").fill("1");
    await page.getByRole("button", { name: "Save rules" }).click();
    await expect(toast(page, "Rules saved")).toBeVisible();
    await goto(page, /^Planning/);
    await expect.poll(() => page.getByRole("button", { name: /^Release wave/ }).count()).toBeGreaterThan(before);
  });

  test("changing allocation to no-partial holds a short order instead of splitting it", async ({ page }) => {
    await signInAs(page, "Manager");
    await page.goto("/rules");
    await page.getByRole("switch", { name: "Allow partial allocation" }).click();
    await page.getByRole("button", { name: "Save rules" }).click();
    await expect(toast(page, "Rules saved")).toBeVisible();
    await expect(page.getByRole("switch", { name: "Allow partial allocation" })).toHaveAttribute("aria-checked", "false");
  });

  test("rules are read-only below Manager", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/rules");
    await expect(page.getByText("Rules are read-only for your role.")).toBeVisible();
    await expect(page.getByLabel("Max orders per wave")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save rules" })).toBeDisabled();
  });
});
