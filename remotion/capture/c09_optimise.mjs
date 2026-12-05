import { session, t } from "./lib.mjs";
const h = await session("c09_optimise");
const { page } = h;
await h.nav(/What-if Simulation/, 2200); h.mark("simulation"); await h.sleep(1500);
await t(async () => {
  await h.click(page.getByLabel("Max orders per wave"), 300); await page.getByLabel("Max orders per wave").fill("5"); await h.sleep(1800); h.mark("sim-wave");
  await h.click(page.getByLabel("Partial orders"), 300); await page.getByLabel("Partial orders").selectOption({ index: 1 }); await h.sleep(2500); h.mark("sim-partial");
  await h.click(page.getByLabel("Allocation"), 300); await page.getByLabel("Allocation").selectOption({ index: 1 }); await h.sleep(2500);
});
await h.nav(/Labor Management/, 2200); h.mark("labor"); await h.sleep(2500);
await t(async () => { await h.scroll(400, 1500); await h.sleep(1200); });
await h.nav(/Warehouse Rules/, 2200); h.mark("rules"); await h.sleep(2500);
await h.nav(/Planning/, 2200); h.mark("slotting");
await t(async () => { await h.click(page.getByRole("tab", { name: /Slotting/ }), 1800); await h.sleep(2500); });
await h.finish();
