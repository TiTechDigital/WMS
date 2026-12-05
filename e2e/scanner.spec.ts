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

test("scanner detection reads the ending key, a prefix and the speed from two scans", async ({ page }) => {
  await signInAs(page, "Admin");
  await page.goto("/settings");
  await page.getByRole("tab", { name: /Devices/ }).click();
  await page.getByRole("button", { name: "Start detection" }).click();
  const box = page.getByTestId("scanner-detect");
  await box.focus();
  // Two scans typed fast, each starting with "#" and ending with Tab, the way a configured scanner would.
  for (const code of ["#LOC-A-01-01", "#4006381333931"]) {
    await page.keyboard.type(code, { delay: 5 });
    await page.keyboard.press("Tab");
    await page.waitForTimeout(500);
  }
  const res = page.getByTestId("scanner-detect-result");
  await expect(res).toContainText("Tab");
  await expect(res).toContainText("#");
  await page.getByRole("button", { name: "Use these settings" }).click();
  await expect(page.getByLabel("Prefix to ignore")).toHaveValue("#");
});
