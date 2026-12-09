import { expect, test } from "@playwright/test";
import { api, expectToast, freeStock, go, PASSWORD, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

test("a transfer between two sites is requested, shipped and received from the screens, and stock moves for real", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1100 });
  const adm = await api("Admin");
  const src = await freeStock(adm, 30);
  const sites = (await adm.get<{ sites: { id: string; code: string }[] }>("/sites")).sites;
  const from = sites.find((s) => s.id === adm.siteId)!;
  const to = sites.find((s) => s.id !== adm.siteId)!;
  const onHand = async (siteId: string) => (await adm.get<{ inventory: { productId: string; total: number }[] }>(`/sites/${siteId}/inventory`)).inventory.filter((r) => r.productId === src.productId).reduce((a, r) => a + r.total, 0);
  const before = { from: await onHand(from.id), to: await onHand(to.id) };

  await signIn(page, "Admin");
  await go(page, /^Network/);
  await page.getByTestId("tab-site-transfers").click();
  await page.getByTestId("new-site-transfer").click();
  await page.getByRole("combobox", { name: "From site" }).click();
  await page.getByRole("option", { name: from.code, exact: true }).click();
  await page.getByRole("combobox", { name: "To site" }).click();
  await page.getByRole("option", { name: new RegExp(`^${to.code}`) }).click();
  await page.getByRole("button", { name: "Product", exact: true }).click();
  await page.getByPlaceholder(/Search or scan/).fill(src.sku);
  await page.getByPlaceholder(/Search or scan/).press("Enter");
  await page.getByLabel("Quantity").fill("5");
  await page.getByTestId("save-site-transfer").click();
  await expectToast(page, /IST-\d+ requested/);

  const list = page.getByTestId("site-transfers").locator("li").first();
  const number = (await list.locator(".font-mono").first().innerText()).trim();
  await page.getByTestId(`ship-${number}`).click();
  await page.getByRole("button", { name: "Ship", exact: true }).last().click();
  await expectToast(page, `${number} shipped`);
  expect(await onHand(from.id)).toBe(before.from - 5); // left the source when shipped
  expect(await onHand(to.id)).toBe(before.to); // not at the destination yet

  await page.getByTestId(`receive-${number}`).click();
  await page.getByLabel(new RegExp(`^Received ${src.sku}`)).fill("4");
  await page.getByLabel(new RegExp(`^Damaged ${src.sku}`)).fill("1");
  await page.getByTestId("confirm-receive").click();
  await expectToast(page, `${number} received`);
  await page.getByRole("combobox", { name: "Show" }).click(); // the default list shows only open transfers
  await page.getByRole("option", { name: "Received", exact: true }).click();
  await expect(page.getByTestId("site-transfers")).toContainText(number);
  await expect(page.getByTestId("site-transfers")).toContainText("Received");
  expect(await onHand(to.id)).toBe(before.to + 4); // only what arrived whole
  await adm.dispose();
});

test("one login links a second company, switches to it, and shows both side by side", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1100 });
  const crashes: string[] = [];
  page.on("pageerror", (e) => crashes.push(e.message));
  await signIn(page, "Admin");
  await page.getByRole("button", { name: /Demo Admin/ }).click();
  await page.getByTestId("open-companies").click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Company").fill("sister");
  await dlg.getByLabel("Work email").fill("owner@sister.test");
  await dlg.getByLabel("Password").fill(PASSWORD);
  await dlg.getByRole("button", { name: "Link company" }).click();
  await expectToast(page, "Company linked");
  await expect(page.getByTestId("company-list")).toContainText("Sister Co");
  await page.keyboard.press("Escape");

  await go(page, /^Network/);
  await page.getByRole("tab", { name: /Companies/ }).click();
  const cards = page.getByTestId("company-cards");
  await expect(cards).toContainText("Sister Co");
  await expect(cards).toContainText("Stokka demo");

  await page.getByRole("button", { name: "Open" }).first().click(); // switch to the other company
  await page.waitForURL((u) => !/network/.test(u.pathname));
  await page.goto("/network"); // the page reloads on its own after a switch; go there once it has settled
  await expect(page.getByTestId("site-cards")).toContainText("SIS-1");
  await expect(page.getByTestId("site-cards")).not.toContainText("WH-ATL"); // the other company's sites are not here

  // A company whose site is not one of the demo's must work on every main screen, not only here.
  for (const path of ["/dashboard", "/inventory", "/picking", "/inbound", "/orders", "/transfers", "/settings", "/shipping"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main")).toBeVisible();
  }
  expect(crashes).toEqual([]);

  // back, and unlink
  await page.getByRole("button", { name: /Sister Owner/ }).click();
  await page.getByTestId("open-companies").click();
  await page.getByRole("dialog").getByRole("button", { name: /^Unlink / }).click();
  await expectToast(page, "Unlinked");
});

test("the Transfers screen sends stock to another site through the real transfer, not a pretend one", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1100 });
  const adm = await api("Admin");
  const src = await freeStock(adm, 30);
  await signIn(page, "Admin");
  await page.goto("/transfers");
  await page.getByRole("button", { name: /New transfer/ }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: /Inter-warehouse/ }).click();
  await dlg.getByRole("button", { name: /^Product/ }).click();
  await page.getByPlaceholder(/Search or scan/).fill(src.sku);
  await page.getByPlaceholder(/Search or scan/).press("Enter");
  await dlg.getByLabel(/Quantity/).fill("2");
  await dlg.locator("form").evaluate((f) => (f as HTMLFormElement).requestSubmit());
  await expectToast(page, /IST-\d+ requested/);
  const list = (await adm.get<{ transfers: { number: string; status: string; lines: { sku: string; quantity: number }[] }[] }>("/site-transfers")).transfers;
  expect(list.some((t) => t.status === "requested" && t.lines.some((l) => l.sku === src.sku && l.quantity === 2))).toBe(true);
  await adm.dispose();
});
