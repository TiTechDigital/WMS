import { expect, test } from "@playwright/test";
import { api, freeStock, signIn } from "./helpers";

// The browser tests use a scripted stand-in for the model (AI_PROVIDER=mock): it looks the first word of the question up
// as a product and answers from what the tool returned. They check the screen and the server rules, not answer quality.
test.describe.configure({ mode: "serial" });

test("ask a question: data lookup, sources, suggestion block, history", async ({ page }) => {
  const mgr = await api("Manager");
  const sku = (await mgr.get<{ products: { sku: string }[] }>("/products")).products[0].sku;
  await signIn(page, "Manager");
  await page.getByTestId("ai-launcher").click();
  const panel = page.getByTestId("ai-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: /below their reorder|pending|happening|blocked/i }).first()).toBeVisible(); // suggested questions

  await panel.getByLabel("Message Stokka AI").fill(`${sku} stock?`);
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByTestId("ai-answer")).toContainText("matching product");
  await expect(panel.getByTestId("ai-sources")).toContainText("From your data");
  await expect(panel.getByTestId("ai-suggestion")).toContainText("not confirmed system data");
  await page.screenshot({ path: "test-results/ai-panel.png" });

  await panel.getByLabel("History").click();
  await expect(panel.getByTestId("ai-history")).toContainText(sku);
  await panel.getByTestId("ai-history").getByRole("button").first().click();
  await expect(panel.getByTestId("ai-user-msg")).toContainText(sku);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  mgr.dispose();
});

test("an Admin can switch it off, and then nobody can ask", async ({ page }) => {
  const admin = await api("Admin");
  await signIn(page, "Admin");
  await page.getByTestId("ai-launcher").click();
  await page.getByLabel("Assistant settings").click();
  await expect(page.getByTestId("ai-settings")).toBeVisible();
  await page.getByRole("switch", { name: "Enable Stokka AI" }).click();
  await expect.poll(async () => (await admin.get<{ enabled: boolean }>("/ai/status")).enabled).toBe(false);
  await page.getByLabel("Assistant settings").click();
  await expect(page.getByText("Stokka AI is off for your company")).toBeVisible();

  const mgr = await api("Manager");
  const r = await mgr.ctx.post("/ai/chat", { data: { message: "hello" } });
  expect(r.status()).toBe(403);

  await admin.ctx.put("/ai/settings", { data: { enabled: true } });
  admin.dispose(); mgr.dispose();
});

test("only an Admin sees the settings", async ({ page }) => {
  await signIn(page, "Manager");
  await page.getByTestId("ai-launcher").click();
  await expect(page.getByLabel("Assistant settings")).toHaveCount(0);
});

test("a change the assistant prepares waits for an Admin, who approves it", async ({ browser }) => {
  const mgr = await api("Manager");
  const row = await freeStock(mgr, 40);
  const dest = (await mgr.get<{ locations: { code: string; status: string }[] }>(`/sites/${mgr.siteId}/locations`)).locations.find((l) => l.status === "active" && l.code !== row.locationCode)!;
  const before = (await mgr.get<{ transfers: unknown[] }>(`/sites/${mgr.siteId}/transfer-orders`)).transfers.length;
  const ask = `propose-transfer ${JSON.stringify({ site: "WH-ATL", fromLocation: row.locationCode, toLocation: dest.code, items: [{ sku: row.sku, quantity: 2 }], reason: "e2e approval" })}`;

  // The manager asks and sends it on.
  const m = await browser.newPage();
  await signIn(m, "Manager");
  await m.getByTestId("ai-launcher").click();
  await m.getByLabel("Message Stokka AI").fill(ask);
  await m.getByRole("button", { name: "Send" }).click();
  const card = m.getByTestId("ai-action");
  await expect(card).toContainText("Nothing changes until an Admin approves it");
  await card.getByRole("button", { name: "Send for approval" }).click();
  await expect(m.getByTestId("ai-waiting")).toBeVisible();
  expect((await mgr.get<{ transfers: unknown[] }>(`/sites/${mgr.siteId}/transfer-orders`)).transfers.length).toBe(before);

  // The Admin sees it waiting and approves it.
  const a = await browser.newPage();
  await signIn(a, "Admin");
  await a.getByTestId("ai-launcher").click();
  await expect(a.getByTestId("ai-approvals-count")).toBeVisible();
  await a.getByLabel(/^Approvals/).click();
  const item = a.getByTestId("ai-approval").filter({ hasText: row.sku });
  await expect(item).toContainText("Requested by");
  await a.screenshot({ path: "test-results/ai-approvals.png" });
  await item.getByRole("button", { name: "Approve" }).click();
  await expect(a.getByText("Nothing is waiting for approval.")).toBeVisible();
  await expect.poll(async () => (await mgr.get<{ transfers: unknown[] }>(`/sites/${mgr.siteId}/transfer-orders`)).transfers.length).toBe(before + 1);

  // The manager's card now shows it was made.
  await m.getByLabel("History").click();
  await m.getByTestId("ai-history").getByRole("button").first().click();
  await expect(m.getByTestId("ai-user-msg").first()).toBeVisible();
  mgr.dispose();
});
