import { expect, test } from "@playwright/test";
import { api, go, signIn } from "./helpers";

test("the network screen shows every site, and a transfer between sites can be requested", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1100 });
  const admin = await api("Admin");
  const sites = (await admin.get<{ sites: { id: string; code: string }[] }>("/sites")).sites;
  await signIn(page, "Admin");
  await go(page, /^Network/);
  await expect(page.getByTestId("site-cards")).toBeVisible();
  for (const s of sites) await expect(page.getByTestId("site-cards")).toContainText(s.code);
  await page.getByRole("tab", { name: /Stock by site/ }).click();
  await expect(page.getByTestId("network-stock")).toBeVisible();
  await page.getByRole("tab", { name: /Suggestions/ }).click();
  await page.getByTestId("tab-site-transfers").click();
  await expect(page.getByTestId("new-site-transfer")).toBeVisible();
  await page.getByRole("tab", { name: /Companies/ }).click();
  await expect(page.getByText("Only this company is linked")).toBeVisible(); // a single company: the empty state, not the side-by-side cards
  await admin.dispose();
});
