import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

// Same policy, but against the real API: sign-in, session cookie, live updates (EventSource) and the portal all go through /api.
const ROUTES = ["/dashboard", "/inventory", "/orders", "/ledger", "/billing", "/settings", "/users", "/handheld", "/handheld/move"];

test("the real app runs under the policy without a single violation", async ({ page, request }) => {
  const h = (await request.get("/login")).headers();
  expect(h["content-security-policy"]).toContain("connect-src 'self'");
  const seenConsole: string[] = [];
  page.on("console", (m) => { if (/Content[- ]Security[- ]Policy|violates the following/i.test(m.text())) seenConsole.push(m.text()); });
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await signIn(page, "Admin");
  for (const r of ROUTES) {
    await page.goto(r);
    await page.waitForTimeout(1200); // the live-update stream keeps the network from ever going idle
    expect(await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []), r).toEqual([]);
  }
  expect(seenConsole).toEqual([]);
});
