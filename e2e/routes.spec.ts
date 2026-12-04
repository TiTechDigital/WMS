import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ROUTES, signInAs, watchErrors } from "./helpers";

test.beforeEach(async ({ page }) => signInAs(page, "Admin"));

for (const route of ROUTES) {
  test(`${route}: renders, no console errors, no WCAG 2.2 AA violations`, async ({ page }) => {
    const errs = watchErrors(page);
    await page.goto(route);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    await page.waitForLoadState("networkidle");

    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
    expect(summary, summary.join("\n")).toEqual([]);
    errs.expectClean();
  });
}

test.describe("phone width", () => {
  test.use({ viewport: { width: 375, height: 800 } });
  for (const route of ROUTES) {
    test(`${route}: no horizontal overflow at 375px`, async ({ page }) => {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test("sidebar lists the new modules and the command palette finds them", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: /Cycle Counts/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Returns/ }).first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").or(page.getByRole("textbox")).first().fill("returns");
  await expect(page.getByText("RMAs, inspection and restock")).toBeVisible();
});
