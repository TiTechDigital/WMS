import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PASSWORD, email } from "./helpers";

// The path a reviewer takes: ChatGPT opens the approval page in a browser that is not signed in, the person signs in, allows, and goes back.
test("a first connection signs in, approves once and returns, without loading the warehouse in between", async ({ page }) => {
  const redirect = "https://chatgpt.com/connector/oauth/e2e-first-connect";
  const reg = await page.request.post("/oauth/register", { data: { client_name: "ChatGPT", redirect_uris: [redirect] } });
  expect(reg.ok()).toBeTruthy();
  const { client_id } = (await reg.json()) as { client_id: string };

  const seen: string[] = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) seen.push(u.pathname); });
  await page.route("https://chatgpt.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>Back in ChatGPT</h1>" }));

  const verifier = randomBytes(32).toString("base64url");
  const ask = new URLSearchParams({ response_type: "code", client_id, redirect_uri: redirect, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s1" });
  await page.goto(`/oauth/authorize?${ask}`);
  await page.waitForURL(/\/login/);
  await page.getByLabel("Company").fill("demo");
  await page.getByLabel("Work email").fill(email("Manager"));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByRole("heading", { name: "Back in ChatGPT" })).toBeVisible();

  const back = new URL(page.url());
  expect(back.searchParams.get("state")).toBe("s1");
  expect(seen.filter((p) => p === "/api/oauth/authorize/decision")).toHaveLength(1);
  expect(seen.filter((p) => p === "/api/sync" || p === "/api/events")).toEqual([]);

  const token = await page.request.post("/oauth/token", { form: { grant_type: "authorization_code", client_id, redirect_uri: redirect, code: back.searchParams.get("code")!, code_verifier: verifier } });
  expect(token.ok()).toBeTruthy();

  // The same browser then opens the app: the warehouse loads there as always.
  const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/sync");
  await page.goto("/dashboard");
  expect((await loaded).ok()).toBeTruthy();
});

test("signing in normally still loads the warehouse", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Company").fill("demo");
  await page.getByLabel("Work email").fill(email("Manager"));
  await page.getByLabel("Password").fill(PASSWORD);
  const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/sync");
  await page.getByRole("button", { name: "Sign in" }).click();
  expect((await loaded).ok()).toBeTruthy();
});
