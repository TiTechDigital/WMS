import { session, t } from "./lib.mjs";
const h = await session("c06b_ship", { role: "Operator", start: "/shipping" });
const { page } = h;
h.mark("shipping"); await h.sleep(2500);
let id = "";
await t(async () => {
  const rate = page.getByRole("button", { name: "Rate & label SO-104313" });
  id = (await rate.getAttribute("aria-label")).replace("Rate & label ", "");
  await h.click(rate, 1500); h.mark("rates");
  const region = page.getByRole("region", { name: `Shipping plan for ${id}` });
  await region.scrollIntoViewIfNeeded(); await h.sleep(2500);
  await h.hover(page.getByText("Cheapest").first()); await h.sleep(3000);
  await h.click(page.getByRole("button", { name: /^Buy .* label$/ }).first(), 1000); h.mark("label");
  await h.toastWait(/Labels created/); await h.sleep(2500);
});
await t(async () => { await h.click(page.getByRole("tab", { name: "Shipments" }), 1800); h.mark("shipments"); await h.sleep(3500); });
await t(async () => { await h.click(page.getByRole("tab", { name: "Manifests" }), 1800); h.mark("manifests"); await h.sleep(3500); });
await h.finish();
