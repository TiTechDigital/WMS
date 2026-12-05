import { expect, test } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

test("the scanner simulator feeds a code like a handheld scanner", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // No field in focus: the code opens the lookup, as a real scan would.
  await page.getByTestId("scanner-simulator").click();
  const sample = page.getByRole("dialog").getByRole("button").filter({ hasText: /\w/ }).nth(1);
  const code = (await sample.innerText()).trim();
  await sample.click();
  await expect(page.getByPlaceholder(/Search SKUs/)).toHaveValue(code);

  errs.expectClean();
});
