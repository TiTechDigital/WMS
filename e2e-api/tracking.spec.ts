import { expect, test } from "@playwright/test";
import { api, freeStock, uniq } from "./helpers";

test("a customer opens the tracking link with no account, subscribes, and the link can be switched off", async ({ browser }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const number = uniq("SO-TRK");
  const o = await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "Tracked Co", shipTo: { name: "Private Name", street1: "Via Riservata 1", city: "Bologna", postalCode: "40100", country: "IT" }, lines: [{ productId: stock.productId, quantity: 1 }] });
  const id = String(o.body.id);
  await sup.post(`/sites/${sup.siteId}/orders/${id}/allocate`);
  const shp = await sup.post(`/sites/${sup.siteId}/shipments`, { number: uniq("SHP-TRK"), orderId: id, carrier: "UPS", service: "Ground", cost: 5, transitDays: 2, cartons: [{ cartonCode: "BX", weightKg: 1, tracking: `1Z${Date.now()}`, items: [{ productId: stock.productId, quantity: 1 }] }] });
  expect(shp.status).toBe(201);
  const shipmentId = String(shp.body.id);
  const link = (await sup.post(`/sites/${sup.siteId}/shipments/${shipmentId}/tracking-link`, {})).body as { url: string };
  const path = new URL(link.url).pathname; // the page lives on the web app, whatever the APP_URL says

  const ctx = await browser.newContext(); // a stranger: no cookies, no session
  const page = await ctx.newPage();
  await page.goto(path);
  await expect(page.getByTestId("track-page")).toContainText(number);
  await expect(page.getByTestId("track-page")).toContainText("Bologna");
  await expect(page.getByTestId("track-status")).toHaveText("Label created");
  await expect(page.getByTestId("track-page")).not.toContainText("Via Riservata");
  await expect(page.getByTestId("track-page")).not.toContainText("Private Name");
  expect(await page.locator("meta[name=robots]").getAttribute("content")).toContain("noindex");

  await page.getByRole("textbox", { name: "Email" }).fill("cliente@example.com");
  await page.getByRole("button", { name: "Notify me" }).click();
  await expect(page.getByTestId("track-subscribed")).toBeVisible();

  const off = await sup.post(`/sites/${sup.siteId}/shipments/${shipmentId}/tracking-link`, { enabled: false });
  expect(off.status).toBe(200);
  await page.reload();
  await expect(page.getByTestId("track-state")).toContainText("switched off");
  await ctx.close();
  await sup.dispose();
});
