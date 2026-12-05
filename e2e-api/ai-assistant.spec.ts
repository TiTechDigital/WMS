import { expect, test } from "@playwright/test";
import { api, signIn } from "./helpers";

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
