import { session, t } from "./lib.mjs";
const h = await session("c06_pick", { role: "Operator" });
const { page } = h;
await h.nav(/Picking/, 2200); h.mark("queue"); await h.sleep(1800);
await t(async () => {
  await h.click(page.getByRole("button", { name: /Queued|SO-/ }).first(), 1500); h.mark("console");
  await h.sleep(2500);
  const sim = page.getByText("Simulate scan:").locator("..").getByRole("button");
  await h.click(sim.nth(1), 800); await page.getByLabel("Scan input").press("Enter"); h.mark("scan-location"); await h.sleep(2200);
  await h.click(sim.nth(2), 800); await page.getByLabel("Scan input").press("Enter"); h.mark("scan-item"); await h.sleep(2500);
});
await t(async () => { await h.click(page.getByRole("button", { name: "Scan with camera" }), 3000); h.mark("camera"); await page.keyboard.press("Escape"); await h.sleep(800); });
await t(async () => { await h.hover(page.getByRole("button", { name: /voice|Voice/ })); await h.sleep(2000); h.mark("voice"); });
await t(async () => { await h.click(page.getByRole("tab", { name: /Pack station/ }).or(page.getByRole("button", { name: /Pack station/ })), 1800); h.mark("pack"); await h.sleep(2000); });
await t(async () => {
  await h.click(page.getByRole("button", { name: "Check all" }), 1200); h.mark("verify"); await h.sleep(1500);
  await h.click(page.getByText("Medium").first(), 1200); h.mark("carton"); await h.sleep(1500);
  await h.click(page.getByRole("button", { name: /Print label/ }), 1500); h.mark("packed"); await h.sleep(2500);
});
await h.nav(/Shipping/, 2200); h.mark("shipping"); await h.sleep(2500);
await t(async () => { await h.click(page.getByRole("button", { name: /Rate & label/ }).first(), 1800); h.mark("rates"); await h.sleep(3500); });
await t(async () => { const d = page.getByRole("dialog"); const b = d.getByRole("button", { name: /Create label|Buy|Generate|Label/ }).first(); await h.click(b, 1800); h.mark("label"); await h.sleep(3500); await page.keyboard.press("Escape"); await h.sleep(600); });
await t(async () => { await h.click(page.getByRole("tab", { name: "Shipments" }), 1800); h.mark("shipments"); await h.sleep(2500); });
await t(async () => { await h.click(page.getByRole("tab", { name: "Manifests" }), 1800); h.mark("manifests"); await h.sleep(2800); });
await h.finish();
