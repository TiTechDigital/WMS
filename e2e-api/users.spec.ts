import { expect, test } from "@playwright/test";
import { api, go, signIn, uniq } from "./helpers";

test.describe.configure({ mode: "serial" });

test("an Admin invites a person, adjusts their screens, and deactivates them", async ({ page }) => {
  const email = `${uniq("nina")}@demo.test`.toLowerCase();
  await page.setViewportSize({ width: 1400, height: 1100 });
  await signIn(page, "Admin");
  await go(page, /^Users & Access/);
  await expect(page.getByTestId("users-table")).toContainText("Demo Admin");

  await page.getByRole("button", { name: /Add person/ }).click();
  const form = page.getByTestId("user-form");
  await form.getByLabel("Full name").fill("Nina Rossi");
  await form.getByLabel("Work email").fill(email);
  await form.getByLabel("Returns").uncheck(); // a worker normally sees Returns: take it away for this person
  await form.getByLabel("Dock & Cross-dock").check(); // and add one they do not normally have
  await expect(form).toContainText("1 added and 1 removed compared with the role");
  await form.getByRole("button", { name: "Send invitation" }).click();

  const row = page.getByTestId(`user-row-${email}`);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Invited");
  await expect(row).toContainText("2 screens adjusted");

  // Changing the role resets the screens; the person can then be edited and switched off.
  await row.getByRole("button", { name: /^Edit/ }).click();
  await page.getByTestId("user-form").getByLabel(/Shift supervisor/).check();
  await page.getByTestId("user-form").getByRole("button", { name: "Save changes" }).click();
  await expect(row).toContainText("Shift supervisor");
  await expect(row).not.toContainText("adjusted");
  await row.getByRole("button", { name: /^Deactivate/ }).click();
  await expect(row).toContainText("Deactivated");
  await row.getByRole("button", { name: /^Reactivate/ }).click();
  await expect(row).toContainText("Invited");

  // An Admin cannot switch off their own account.
  await expect(page.getByTestId("user-row-admin@demo.test").getByRole("button", { name: /Deactivate/ })).toHaveCount(0);
});

test("a worker's menu has the floor only, and other screens say so", async ({ page }) => {
  await signIn(page, "Operator");
  await expect(page).toHaveURL(/\/picking/);
  const nav = page.locator("aside nav");
  await expect(nav.getByRole("link", { name: /Picking & Packing/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Inbound Operations/ })).toBeVisible();
  for (const hidden of [/Billing/, /Warehouse Rules/, /Users & Access/, /Analytics/]) await expect(nav.getByRole("link", { name: hidden })).toHaveCount(0);
  await page.goto("/billing");
  await expect(page.getByTestId("no-access")).toBeVisible();
  await page.goto("/users");
  await expect(page.getByTestId("no-access")).toBeVisible();
  await page.screenshot({ path: "test-results/worker-no-access.png" });
});

test("the server refuses user management to anyone but an Admin", async () => {
  const mgr = await api("Manager");
  expect((await mgr.ctx.get("/users")).status()).toBe(403);
  mgr.dispose();
  const admin = await api("Admin");
  const list = await admin.get<{ users: { email: string }[] }>("/users");
  expect(list.users.map((u) => u.email)).toContain("admin@demo.test");
  admin.dispose();
});
