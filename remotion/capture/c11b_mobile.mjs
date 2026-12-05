import { session, t } from "./lib.mjs";
const h = await session("c11b_mobile", { mobile: true });
const { page } = h;
h.mark("mobile-dashboard"); await h.sleep(2500);
await h.scroll(500, 1800); await h.sleep(1500);
await h.goto("/picking", 1800); h.mark("mobile-pick"); await h.sleep(2200);
await h.goto("/inventory", 1800); h.mark("mobile-inventory"); await h.sleep(2200);
await t(async () => { await page.context().setOffline(true); await h.sleep(2500); h.mark("offline"); await page.context().setOffline(false); await h.sleep(1500); });
await h.finish();
