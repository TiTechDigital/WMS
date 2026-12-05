import { session, t } from "./lib.mjs";
const h = await session("c05_orders", { role: "Manager" });
const { page } = h;
await h.nav(/^Orders/, 2200); h.mark("orders"); await h.sleep(1500);
await t(async () => { await h.click(page.getByRole("row").nth(2), 1200); h.mark("order-drawer"); await h.sleep(2500); await page.keyboard.press("Escape"); await h.sleep(500); });
await h.nav(/^Planning/, 2200); h.mark("planning"); await h.sleep(2000);
await t(async () => {
  const release = page.getByRole("button", { name: /^Release wave/ }).first();
  const label = (await release.getAttribute("aria-label")).replace("Release wave ", "");
  await h.click(release, 1200); h.mark("release");
  await h.click(page.getByRole("alertdialog").getByRole("button", { name: /^Release \d+ orders/ }), 600);
  await h.toastWait(`${label} released`); await h.sleep(2500);
});
await t(async () => { await h.click(page.getByRole("tab", { name: "Replenishment" }), 1500); h.mark("replen"); await h.sleep(2500); });
await h.nav(/Warehouse Rules/, 2200); h.mark("rules"); await h.sleep(2500);
await h.nav(/Outbound/, 2200); h.mark("outbound"); await h.sleep(3000);
await h.finish();
