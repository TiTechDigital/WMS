import { chromium } from "/home/user/WMS/node_modules/@playwright/test/index.mjs";
import fs from "node:fs";
export const BASE = "http://localhost:3100";
export const RAW = "/home/user/WMS/remotion/raw";
const SLOW = Number(process.env.SLOW || 1);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms >= 100 ? ms * SLOW : ms));

const CURSOR = `
(() => {
  if (window.__cur) return;
  const mk = () => {
    if (!document.body) return setTimeout(mk, 30);
    const c = document.createElement("div");
    c.id = "__cur";
    c.style.cssText = "position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transition:none;transform:translate(-100px,-100px)";
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.7-7.6L21 10.7z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const r = document.createElement("div");
    r.id = "__ring";
    r.style.cssText = "position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #2563eb;background:rgba(37,99,235,.18);z-index:2147483646;pointer-events:none;opacity:0;transform:scale(.4)";
    document.body.append(r, c);
    window.__cur = c;
    document.addEventListener("mousemove", (e) => { c.style.transform = "translate(" + e.clientX + "px," + e.clientY + "px)"; }, true);
    document.addEventListener("mousedown", (e) => {
      r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px";
      r.animate([{ opacity: 1, transform: "scale(.4)" }, { opacity: 0, transform: "scale(1.5)" }], { duration: 550, easing: "ease-out" });
    }, true);
  };
  mk();
})();`;

export async function session(name, { role = "Manager", user = "Alex Morgan", mobile = false, seed = true, start = "/dashboard" } = {}) {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const vp = mobile ? { width: 430, height: 932 } : { width: 1920, height: 1080 };
  const ctx = await browser.newContext({
    viewport: vp,
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    permissions: ["camera", "microphone"],
  });
  await ctx.addInitScript(({ role, user, seed }) => {
    if (seed && !window.sessionStorage.getItem("seeded")) {
      window.sessionStorage.setItem("seeded", "1");
      window.localStorage.setItem("wms.session", JSON.stringify({ name: user, email: "alex@stokka.com", role }));
    }
  }, { role, user, seed });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage(); page.setDefaultTimeout(6000);
  const cdp = await ctx.newCDPSession(page);
  const fdir = `${RAW}/_frames_${name}`;
  fs.rmSync(fdir, { recursive: true, force: true });
  fs.mkdirSync(fdir, { recursive: true });
  const frames = [];
  cdp.on("Page.screencastFrame", async (f) => {
    const i = frames.length;
    frames.push(f.metadata.timestamp);
    fs.writeFileSync(`${fdir}/${String(i).padStart(6, "0")}.jpg`, Buffer.from(f.data, "base64"));
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: vp.width, maxHeight: vp.height, everyNthFrame: 1 });
  const t0 = Date.now();
  const marks = [];
  const mark = (label) => { marks.push({ t: +((Date.now() - t0) / 1000).toFixed(2), label }); console.log(`  [${name}] ${(Date.now() - t0) / 1000}s ${label}`); };
  let pos = { x: 960, y: 540 };
  const move = async (x, y, steps = 28) => {
    const sx = pos.x, sy = pos.y;
    for (let i = 1; i <= steps; i++) {
      const k = i / steps, e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      await page.mouse.move(sx + (x - sx) * e, sy + (y - sy) * e);
      await sleep(14);
    }
    pos = { x, y };
  };
  const h = {
    page, mark, sleep,
    async hover(loc) { const b = await loc.first().boundingBox(); if (b) await move(b.x + b.width / 2, b.y + b.height / 2); },
    async click(loc, pause = 700) {
      await loc.first().scrollIntoViewIfNeeded();
      const b = await loc.first().boundingBox();
      if (b) await move(b.x + Math.min(b.width / 2, 120), b.y + b.height / 2);
      await sleep(250);
      await loc.first().click();
      await sleep(pause);
    },
    async type(loc, text, pause = 600) {
      await h.click(loc, 150);
      await loc.first().fill("");
      await loc.first().pressSequentially(text, { delay: 70 });
      await sleep(pause);
    },
    async scroll(px, ms = 1400) {
      const steps = 40;
      for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, px / steps); await sleep(ms / steps); }
    },
    async goto(url, wait = 1600) { await page.goto(BASE + url, { waitUntil: "networkidle" }); await sleep(wait); },
    async nav(name, wait = 1500) { await h.click(page.getByRole("navigation").getByRole("link", { name })); await sleep(wait); },
    async toastWait(text, ms = 4000) { await page.locator("[data-sonner-toast]").filter({ hasText: text }).first().waitFor({ timeout: ms }).catch(() => {}); },
    async finish() {
      await sleep(400);
      await cdp.send("Page.stopScreencast").catch(() => {});
      await ctx.close();
      fs.mkdirSync(RAW, { recursive: true });
      // concat list with real frame durations, resampled to constant 30fps
      let list = "";
      for (let i = 0; i < frames.length; i++) {
        const d = i < frames.length - 1 ? frames[i + 1] - frames[i] : 0.2;
        list += `file '${fdir}/${String(i).padStart(6, "0")}.jpg'\nduration ${Math.max(d, 0.001).toFixed(4)}\n`;
      }
      list += `file '${fdir}/${String(frames.length - 1).padStart(6, "0")}.jpg'\n`;
      fs.writeFileSync(`${fdir}/list.txt`, list);
      const { execFileSync } = await import("node:child_process");
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${fdir}/list.txt`, "-vf", `fps=30,scale=${vp.width}:${vp.height}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", `${RAW}/${name}.mp4`]);
      fs.rmSync(fdir, { recursive: true, force: true });
      fs.writeFileSync(`${RAW}/${name}.marks.json`, JSON.stringify(marks, null, 1));
      await browser.close();
      console.log(`done ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    },
  };
  await page.goto(BASE + start, { waitUntil: "networkidle" });
  await sleep(1500);
  return h;
}
export const t = async (fn) => { try { await fn(); } catch (e) { console.log("  (skipped step:", String(e.message).split("\n")[0].slice(0, 110), ")"); } };
