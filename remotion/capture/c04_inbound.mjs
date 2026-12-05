import { session, t } from "./lib.mjs";
const h = await session("c04_inbound");
const { page } = h;
await h.nav(/Inbound/, 2200); h.mark("pipeline");
await h.sleep(2000);
await t(async () => {
  await h.click(page.getByRole("row", { name: /Putaway/ }).first(), 1500); h.mark("putaway");
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("list", { name: "Suggested putaway locations" }).waitFor({ timeout: 4000 });
  await h.hover(sheet.getByText("Best fit").first()); await h.sleep(3500);
  await h.click(sheet.getByRole("button", { name: /Confirm putaway/ }), 1200); h.mark("posted");
  await h.toastWait(/Stock posted/); await h.sleep(2500);
});
await t(async () => { await page.keyboard.press("Escape"); await h.sleep(500); });
await h.nav(/Dock/, 2200); h.mark("dock"); await h.sleep(2500);
await h.nav(/Quality/, 2200); h.mark("quality"); await h.sleep(2500);
await h.goto("/documents", 1500); h.mark("documents"); await h.sleep(2500);
await h.finish();
