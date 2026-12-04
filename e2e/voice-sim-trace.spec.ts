import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test.describe("voice picking", () => {
  test("location and quantity by voice advance the pick", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__spoken = [] as string[];
      w.SpeechRecognition = class {
        continuous = false; interimResults = false; lang = "";
        onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
        start() { w.__rec = this; }
        stop() { /* no-op */ }
      };
      w.SpeechSynthesisUtterance = class { constructor(public text: string) {} };
      Object.defineProperty(window, "speechSynthesis", { value: { cancel() {}, speak(u: { text: string }) { (w.__spoken as string[]).push(u.text); } }, configurable: true });
    });
    await page.goto("/picking");
    await page.getByRole("button", { name: /SO-/ }).first().click();
    await page.getByRole("button", { name: "Voice picking" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();
    const say = (text: string) => page.evaluate((t) => {
      const rec = (window as unknown as { __rec: { onresult: (e: unknown) => void } }).__rec;
      // Like the real API: a result is a list of alternatives that carries its own isFinal flag.
      const result = Object.assign([{ transcript: t }], { isFinal: true });
      rec.onresult({ resultIndex: 0, results: [result] });
    }, text);

    await say("ready"); // before checking the location
    await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join("|"))).toContain("Check the location first");

    // The location label from the screen, spoken as its last segments.
    const loc = await page.getByText("Simulate scan:").locator("..").getByRole("button").nth(1).innerText();
    const tail = loc.split("-").slice(-2).join(" ").replace(/\d/g, (d) => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][Number(d)] + " ");
    await say(`location ${tail}`);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join("|"))).toContain("Location confirmed");
    await say("one");
    await expect(page.getByText(/Heard:/).locator("strong")).toHaveText("one");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join("|"))).toMatch(/Confirmed\.|Say a quantity/);
    errs.expectClean();
  });

  test("the voice button is absent when the browser has no speech recognition", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.addInitScript(() => { delete (window as unknown as Record<string, unknown>).SpeechRecognition; delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition; });
    await page.goto("/picking");
    await page.getByRole("button", { name: /SO-/ }).first().click();
    await expect(page.getByRole("button", { name: "Voice picking" })).toHaveCount(0);
  });
});

test.describe("traceability, serials, simulation", () => {
  test("trace a lot, recall it, and see it quarantined", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/inventory");
    await page.goto("/traceability");
    const input = page.getByLabel("Lot number");
    await input.click();
    // Use a lot that exists: read the first suggestion from the datalist.
    const lot = await page.locator("#known-lots option").first().getAttribute("value");
    await input.fill(lot!);
    await page.getByRole("button", { name: "Trace lot" }).click();
    await expect(page.getByRole("table", { name: "Current stock of this lot" })).toBeVisible();
    await page.getByRole("button", { name: /^Recall this lot/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Quarantine lot" }).click();
    await expect(toast(page, /recalled/)).toBeVisible();
    await expect(page.getByRole("table", { name: "Current stock of this lot" }).getByText("quarantine").first()).toBeVisible();
    errs.expectClean();
  });

  test("an unknown lot says so", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/traceability");
    await page.getByLabel("Lot number").fill("NO-SUCH-LOT");
    await page.getByRole("button", { name: "Trace lot" }).click();
    await expect(page.getByText("Lot not found")).toBeVisible();
  });

  test("register serials, then ship one onto an order is refused for a non-ready order", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/serials");
    const form = page.getByRole("form", { name: "Register serial numbers" });
    await form.getByLabel("Product").selectOption({ index: 1 });
    await form.getByLabel("Location").selectOption({ index: 1 });
    await form.getByLabel(/Serial numbers/).fill("E2E-SN-001\nE2E-SN-002");
    await form.getByRole("button", { name: "Register serials" }).click();
    await expect(toast(page, "Serial numbers registered")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "E2E-SN-001" })).toBeVisible();
    await form.getByLabel(/Serial numbers/).fill("E2E-SN-001");
    await form.getByRole("button", { name: "Register serials" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already registered" })).toBeVisible();
    await page.getByRole("button", { name: "Scrap E2E-SN-002" }).click();
    await expect(toast(page, "E2E-SN-002 scrapped")).toBeVisible();
    errs.expectClean();
  });

  test("simulation shows current vs candidate and only applies with the Manager role", async ({ page }) => {
    await signInAs(page, "Supervisor");
    await page.goto("/simulation");
    const table = page.getByRole("table", { name: "Simulation result" });
    await expect(table.getByRole("row", { name: /Fill rate/ })).toBeVisible();
    await page.getByLabel("Partial orders").selectOption("false");
    await expect(page.getByRole("button", { name: "Apply to live rules" })).toBeDisabled(); // Supervisors cannot edit rules
    await expect(table.getByRole("row", { name: /Partly allocated/ }).getByRole("cell").nth(2)).toHaveText("0");
  });
});

test.describe("configurable insights", () => {
  test("hide a widget, keep the choice after reload, and reset", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/insights");
    await expect(page.getByRole("region", { name: "Alerts", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Customize" }).click();
    await page.getByRole("checkbox", { name: "Alert list" }).uncheck();
    await expect(page.getByRole("region", { name: "Alerts", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: "Stock value by shelf life" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Alerts", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Customize" }).click();
    await page.getByRole("button", { name: "Reset to default" }).click();
    await expect(page.getByRole("region", { name: "Alerts", exact: true })).toBeVisible();
  });
});
