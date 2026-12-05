import { expect, request as pwRequest, test } from "@playwright/test";
import { signIn } from "./helpers";

// Runs with EDGE_ENFORCE=1: the API refuses anything that did not come through the web app's edge. The whole suite therefore also proves
// that normal use through the web app still works.

test("the API host refuses direct access, while the same requests through the web app work", async ({ page }) => {
  const direct = await pwRequest.newContext({ baseURL: "http://localhost:4100" });
  const login = { tenant: "demo", email: "admin@demo.test", password: "demo-password-123" };
  const r = await direct.post("/auth/login", { data: login });
  expect(r.status()).toBe(403);
  expect((await r.json()).error).toBe("edge_required");
  // forged edge and forwarding headers on a direct call do not help
  const forged = await direct.post("/auth/login", { data: login, headers: { "x-stokka-edge": "guess", "x-stokka-client-ip": "6.6.6.6", "x-forwarded-for": "6.6.6.6", "true-client-ip": "6.6.6.6", "x-real-ip": "6.6.6.6" } });
  expect(forged.status()).toBe(403);
  expect((await direct.get("/sites")).status()).toBe(403);
  expect((await direct.get("/ping")).status()).toBe(200); // health stays open and minimal
  expect(await (await direct.get("/health")).json()).toEqual({ ok: true });
  await direct.dispose();

  await signIn(page, "Admin"); // through the web app: works
  const seen = await page.evaluate(async () => {
    const res = await fetch("/api/diagnostics/client-ip", { headers: { "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.7", "true-client-ip": "6.6.6.8", "x-stokka-client-ip": "6.6.6.9", "x-stokka-edge": "guess" }, credentials: "include" });
    return { status: res.status, body: await res.json() };
  });
  expect(seen.status).toBe(200);
  expect(seen.body.viaEdge).toBe(true);
  expect(JSON.stringify(seen.body)).not.toMatch(/6\.6\.6\./); // nothing a caller wrote reached the API as an address
  expect(JSON.stringify(seen.body)).not.toContain("e2e-edge-secret");
});
