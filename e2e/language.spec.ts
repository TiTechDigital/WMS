import { expect, test } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

test("the language switcher translates the app and remembers the choice", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();

  await page.getByTestId("language-switcher").click();
  await page.getByRole("menuitem", { name: /Italiano/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "it");
  await expect(page.getByRole("heading", { level: 1, name: "Giacenze" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Giacenze" })).toBeVisible();

  await page.getByTestId("language-switcher").click();
  await page.getByRole("menuitem", { name: /Shqip/ }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "sq");
  await expect(page.getByRole("heading", { level: 1, name: "Inventari" })).toBeVisible();

  await page.getByTestId("language-switcher").click();
  await page.getByRole("menuitem", { name: /English/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
  errs.expectClean();
});
