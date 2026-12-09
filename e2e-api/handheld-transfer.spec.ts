import { expect, test, type Page } from "@playwright/test";
import { api, freeStock, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });
const scan = async (page: Page, code: string) => { await page.locator("#hh-scan").fill(code); await page.keyboard.press("Enter"); };

/** A transfer from the first site to another, already shipped, so it is "on its way" to the second. */
async function inTransit(qty: number) {
  const sup = await api("Supervisor");
  const src = await freeStock(sup, 40);
  const sites = (await sup.get<{ sites: { id: string; code: string }[] }>("/sites")).sites;
  const to = sites.find((s) => s.id !== sup.siteId)!;
  const made = await sup.post("/site-transfers", { fromSiteId: sup.siteId, toSiteId: to.id, reason: "e2e", lines: [{ productId: src.productId, quantity: qty }] });
  expect(made.status).toBe(201);
  const id = String(made.body.id), number = String(made.body.number);
  expect((await sup.post(`/site-transfers/${id}/ship`, { idempotencyKey: `e2e-${id}`, carrier: "Own truck" })).status).toBe(200);
  const locs = (await sup.get<{ locations: { code: string; type: string; status: string }[] }>(`/sites/${to.id}/locations`)).locations;
  const shelf = locs.find((l) => l.status === "active" && ["pick-bin", "pallet", "bulk"].includes(l.type))!;
  const onHand = async () => (await sup.get<{ inventory: { productId: string; total: number }[] }>(`/sites/${to.id}/inventory`)).inventory.filter((r) => r.productId === src.productId).reduce((a, r) => a + r.total, 0);
  return { sup, id, number, shelf: shelf.code, onHand, sku: src.sku };
}

test("a handheld receives goods from another site", async ({ page }) => {
  const t = await inTransit(6);
  const before = await t.onHand();
  await signIn(page, "Supervisor");
  await page.goto("/handheld/transfer-in");
  await page.getByTestId(`hh-transfer-${t.number}`).click();
  await page.getByLabel(new RegExp(`^Received ${t.sku}`)).fill("5");
  await page.getByLabel(new RegExp(`^Damaged ${t.sku}`)).fill("1");
  await scan(page, "NOT-A-SHELF");
  await expect(page.locator("main [role=alert]")).toContainText("not a shelf");
  await scan(page, t.shelf);
  await expect(page.getByTestId("hh-transfer-where")).toContainText(t.shelf);
  await page.getByTestId("hh-transfer-book").click();
  await expect.poll(t.onHand).toBe(before + 5); // five whole, one damaged
  await t.sup.dispose();
});

test("with no signal the receipt is kept on the device and booked in when the network returns", async ({ page, context }) => {
  const t = await inTransit(4);
  const before = await t.onHand();
  await signIn(page, "Supervisor");
  await page.goto("/handheld/transfer-in");
  await expect(page.getByTestId(`hh-transfer-${t.number}`)).toBeVisible(); // the list is read (and kept) while there is a connection
  await page.getByTestId(`hh-transfer-${t.number}`).click();
  await scan(page, t.shelf);
  await context.setOffline(true);
  await page.getByTestId("hh-transfer-book").click();
  await expect(page.getByTestId("queue-badge")).toBeVisible();
  expect(await t.onHand()).toBe(before); // nothing at the server yet
  await expect(page.getByTestId(`hh-transfer-${t.number}`)).toHaveCount(0); // not offered a second time

  await context.setOffline(false);
  await expect(page.getByTestId("queue-badge")).toBeHidden({ timeout: 30_000 });
  await expect.poll(t.onHand).toBe(before + 4);
  await t.sup.dispose();
});
