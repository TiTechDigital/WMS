import { expect, test } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

test("signed-out visitors are sent to login and returned afterwards", async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto("/inventory");
  await expect(page).toHaveURL(/\/login\?next=%2Finventory/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();

  await page.getByLabel(/Full name/).fill("Pat Doe");
  await page.getByLabel(/Work email/).fill("pat@example.com");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
  errs.expectClean();
});

test("sign out ends the session", async ({ page }) => {
  await signInAs(page, "Operator");
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: /Test Operator/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/orders");
  await expect(page).toHaveURL(/\/login\?next=%2Forders/);
});

test("login ignores off-site redirect targets", async ({ page }) => {
  await page.goto("/login?next=//evil.example.com");
  await page.getByLabel(/Full name/).fill("Pat Doe");
  await page.getByLabel(/Work email/).fill("pat@example.com");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:3100\/dashboard$/);
});

test("a corrupt stored session is treated as signed out", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("wms.session", "{not json"));
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});
