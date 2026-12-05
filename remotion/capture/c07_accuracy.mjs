import { session, t } from "./lib.mjs";
const h = await session("c07_accuracy");
const { page } = h;
const toast = (x) => page.locator("[data-sonner-toast]").filter({ hasText: x });
await h.nav(/Cycle Counts/, 2200); h.mark("counts"); await h.sleep(1500);
await t(async () => {
  await h.click(page.getByRole("button", { name: "New count" }), 1200);
  await page.getByLabel(/Max lines/).fill("3"); await h.sleep(900);
  await h.click(page.getByRole("button", { name: "Schedule count" }), 800); h.mark("scheduled");
  const txt = await toast(/scheduled/).first().innerText(); const id = txt.match(/CC-\d+/)[0];
  await h.sleep(1500);
  await h.click(page.getByRole("button", { name: `Start ${id}` }), 1500); h.mark("blind");
  await h.sleep(2200);
  const sheet = page.getByRole("dialog");
  const inputs = sheet.getByRole("textbox", { name: /Counted quantity/ });
  const n = await inputs.count();
  for (let i = 0; i < n; i++) { await h.click(inputs.nth(i), 200); await inputs.nth(i).fill(String(i === 0 ? 0 : 5)); await h.sleep(500); }
  await h.click(sheet.getByRole("button", { name: /Submit count/ }), 1500); h.mark("review");
  await h.sleep(3000);
  await page.keyboard.press("Escape"); await h.sleep(600);
});
await h.nav(/Lot Traceability/, 2200); h.mark("trace"); await h.sleep(2000);
await t(async () => { await h.type(page.getByPlaceholder(/L2630/), "L2640-4378", 800); await h.click(page.getByRole("button", { name: "Trace lot" }), 1500); h.mark("trace-lot"); await h.sleep(3500); await h.scroll(450, 1800); await h.sleep(2000); });
await h.nav(/Serial Numbers/, 2200); h.mark("serials"); await h.sleep(2500);
await h.nav(/Activity Logs/, 2200); h.mark("audit"); await h.sleep(1500);
await h.scroll(400, 1500); await h.sleep(1500);
await h.finish();
