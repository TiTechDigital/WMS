import { expect, test } from "@playwright/test";
import { signInAs } from "./helpers";

const ROUTES = ["/dashboard", "/inventory", "/orders", "/picking", "/shipping", "/ledger", "/planning", "/settings", "/reports", "/billing", "/handheld", "/handheld/move"];

test("every response carries the security headers", async ({ request }) => {
  for (const path of ["/login", "/dashboard", "/handheld", "/sw.js", "/manifest.webmanifest"]) {
    const h = (await request.get(path)).headers();
    expect(h["content-security-policy"], path).toContain("default-src 'self'");
    expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], path).toContain("object-src 'none'");
    expect(h["content-security-policy"], path).not.toContain("unsafe-eval");
    const script = h["content-security-policy"].split("; ").find((d: string) => d.startsWith("script-src")) ?? "";
    expect(script, path).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(script, path).not.toContain("unsafe-inline");
    expect(h["strict-transport-security"], path).toMatch(/max-age=\d{7,}/);
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"], path).toContain("camera=(self)");
  }
});

test("each page response gets its own script nonce, and Next puts it on its inline scripts", async ({ request }) => {
  const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)![1];
  const a = await request.get("/login"), b = await request.get("/login");
  const na = nonceOf(a.headers()["content-security-policy"]), nb = nonceOf(b.headers()["content-security-policy"]);
  expect(na).not.toBe(nb);
  const html = await a.text();
  expect(html).toContain(`nonce="${na}"`);
  expect(html).not.toMatch(/<script(?![^>]*\bnonce=)(?![^>]*\bsrc=)[^>]*>/); // no inline script without the nonce
});

test("the main screens run under the policy without a single violation", async ({ page }) => {
  await signInAs(page, "Admin");
  const violations: string[] = [];
  page.on("console", (m) => { if (/Content[- ]Security[- ]Policy|violates the following/i.test(m.text())) violations.push(m.text()); });
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  for (const r of ROUTES) {
    await page.goto(r);
    await page.waitForLoadState("networkidle");
    const seen = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
    expect(seen, r).toEqual([]);
  }
  expect(violations).toEqual([]);

  // Control: the detector really sees a violation, and the policy really blocks foreign origins.
  const blocked = await page.evaluate(async () => {
    const r = await fetch("https://example.org/x").then(() => "allowed", () => "blocked");
    await new Promise((res) => setTimeout(res, 100));
    return { r, seen: (window as unknown as { __csp: string[] }).__csp };
  });
  expect(blocked.r).toBe("blocked");
  expect(blocked.seen.join(" ")).toContain("connect-src");
});
