import { chromium } from "/home/user/WMS/node_modules/@playwright/test/index.mjs";
import fs from "node:fs";
const BASE = "http://localhost:3100";
const OUT = "/home/user/WMS/remotion/public/shots";
const routes = process.argv.slice(2).length ? process.argv.slice(2) : ["dashboard","analytics","inventory","products","locations","inbound","outbound","picking","transfers","planning","shipping","dock","quality","kitting","billing","import","insights","ledger","documents","traceability","serials","simulation","labor","rules","lpns","cycle-counts","returns","adjustments","orders","suppliers","customers","employees","reports","activity","settings"];
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await ctx.addInitScript(() => {
  if (window.sessionStorage.getItem("seeded")) return;
  window.sessionStorage.setItem("seeded", "1");
  window.localStorage.setItem("wms.session", JSON.stringify({ name: "Alex Morgan", email: "alex@stokka.com", role: "Manager" }));
});
const page = await ctx.newPage();
for (const r of routes) {
  await page.goto(`${BASE}/${r}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${OUT}/${r}.png` });
  console.log("ok", r);
}
await browser.close();
