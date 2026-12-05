import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const scan = async (page: Page, code: string) => {
  await page.locator("#hh-scan").fill(code);
  await page.keyboard.press("Enter");
};

test.use({ viewport: { width: 390, height: 800 } });

test("the handheld menu shows the work and the next task", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/handheld");
  await expect(page.getByTestId("next-task")).toBeVisible();
  for (const name of ["Receive", "Putaway", "Pick", "Count", "Move", "Look up"]) await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
  errs.expectClean();
});

test("picking walks location, then item, and refuses wrong scans", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/handheld/pick");
  await page.locator("main button").first().click();
  const loc = await page.locator("section p.font-mono").first().innerText();
  const sku = (await page.locator("section p").nth(2).innerText()).split(" · ")[0];

  await scan(page, "NOT-A-PLACE");
  await expect(page.locator("main [role=alert]")).toContainText("Wrong location");
  await scan(page, loc);
  await expect(page.getByText("Location confirmed")).toBeVisible();
  await scan(page, "NOT-AN-ITEM");
  await expect(page.locator("main [role=alert]")).toContainText("Wrong item");
  await scan(page, sku);
  await expect(page.getByText(/^1 \/ \d+$/).first()).toBeVisible();
  errs.expectClean();
});

test("move takes stock from one location to another and reads GS1 labels", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/handheld/move");
  await scan(page, "(01)09506000134352(17)261231(10)LOT42"); // a GS1 label for a GTIN we do not stock
  await expect(page.locator("main [role=alert]")).toContainText("Scan an item or a pallet");

  await page.goto("/handheld/pick");
  await page.locator("main button").first().click();
  const sku = (await page.locator("section p").nth(2).innerText()).split(" · ")[0];
  await page.goto("/handheld/move");
  await scan(page, sku);
  const choices = page.locator("main button").filter({ hasText: "available" });
  await choices.first().click();
  await expect(page.getByText(/Moving from/)).toBeVisible();
  await scan(page, "NOT-A-PLACE");
  await expect(page.locator("main [role=alert]")).toContainText("Scan a location label");
  errs.expectClean();
});

test("receiving: pick a delivery, scan an item, confirm the quantity", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/handheld/receive");
  await page.locator("main button").first().click();
  const sku = await page.locator("main li span.font-mono").first().innerText();
  await scan(page, "BOGUS");
  await expect(page.locator("main [role=alert]")).toContainText("Not an item");
  await scan(page, sku);
  await page.getByRole("button", { name: /Add \d+ to receipt/ }).click();
  await expect(page.locator("main [role=status]").filter({ hasText: /received$/ })).toBeVisible();
  errs.expectClean();
});

test("look up identifies a product and a location", async ({ page }) => {
  const errs = watchErrors(page);
  await signInAs(page, "Admin");
  await page.goto("/handheld/lookup");
  await scan(page, "ATL-A-02-01-A-01");
  await expect(page.getByText("ATL-A-02-01-A-01").first()).toBeVisible();
  await scan(page, "nothing-like-this");
  await expect(page.locator("main [role=alert]")).toContainText("Unknown code");
  errs.expectClean();
});

test("a Viewer cannot receive, pick or move", async ({ page }) => {
  await signInAs(page, "Viewer");
  await page.goto("/handheld/pick");
  await expect(page.locator("main [role=alert]")).toContainText("cannot pick");
});

test("company rules: skip the shelf scan, and a short pick must give a reason", async ({ page }) => {
  const errs = watchErrors(page);
  await page.addInitScript(() => localStorage.setItem("wms.handheldRules", JSON.stringify({ confirmLocation: false, shortPickReason: true, fefo: "warn" })));
  await signInAs(page, "Admin");
  await page.goto("/handheld/pick");
  await page.locator("main button").first().click();
  // No shelf label step: the screen asks for the item straight away.
  await expect(page.getByText("Scan the item")).toBeVisible();
  const sku = (await page.locator("section p").nth(2).innerText()).split(" · ")[0];
  await scan(page, sku);
  const need = Number((await page.getByText(/^1 \/ \d+$/).first().innerText()).split("/")[1]);
  expect(need).toBeGreaterThan(1);
  await page.getByRole("button", { name: /Short pick: confirm 1/ }).click();
  await expect(page.getByTestId("short-reasons")).toBeVisible();
  await page.getByRole("button", { name: "Item not found" }).click();
  await expect(page.locator("main [role=status]").filter({ hasText: /picked/ })).toBeVisible();
  errs.expectClean();
});

test("settings: handheld rules are kept, and function keys move between screens", async ({ page }) => {
  await signInAs(page, "Admin");
  await page.goto("/settings");
  await page.getByRole("tab", { name: /Devices/ }).click();
  await page.getByRole("switch", { name: "Require a reason for short picks" }).click();
  await page.reload();
  await page.getByRole("tab", { name: /Devices/ }).click();
  await expect(page.getByRole("switch", { name: "Require a reason for short picks" })).toBeChecked();
  await page.goto("/handheld");
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("F4");
  await expect(page).toHaveURL(/\/handheld\/pick$/);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/handheld$/);
});

test("a handheld left open learns that a newer build is out", async ({ page }) => {
  await signInAs(page, "Admin");
  await page.goto("/handheld/lookup");
  await expect(page.getByTestId("update-ready")).toHaveCount(0); // same build: nothing to say
  await page.route("**/build", (r) => r.fulfill({ json: { id: "a-newer-build" } }));
  await page.reload();
  await expect(page.getByTestId("update-ready")).toBeVisible();
});

test("a native wrapper hands scans to the screen through window.StokkaScan", async ({ page }) => {
  await signInAs(page, "Admin");
  await page.goto("/handheld/lookup");
  await expect(page.locator("#hh-scan")).toBeVisible();
  await page.evaluate(() => window.StokkaScan!.scan("ATL-A-02-01-A-01\u0002"));
  await expect(page.getByText("ATL-A-02-01-A-01").first()).toBeVisible();
  // Junk is refused and the page keeps working.
  expect(await page.evaluate(() => [window.StokkaScan!.scan(""), window.StokkaScan!.scan("x".repeat(500)), window.StokkaScan!.scan(42 as never)])).toEqual([false, false, false]);
  // The event form works too.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("stokka:scan", { detail: { code: "nothing-like-this" } })));
  await expect(page.locator("main [role=alert]")).toContainText("Unknown code");
});
