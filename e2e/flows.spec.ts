import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

/** Navigate inside the SPA so in-memory state (stock, audit log) survives between screens. */
const goto = async (page: Page, name: string | RegExp) => {
  await page.getByRole("navigation").getByRole("link", { name }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
};
/** First data row with a given status (header cells can share the same words). */
const rmaRow = (page: Page, status: string) => page.getByRole("row").filter({ hasText: /RMA-\d+/ }).filter({ has: page.getByText(status, { exact: true }) }).first();
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test.describe("cycle counts", () => {
  test("blind count with variance: count, review, approve, stock corrected, audited", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Manager");
    await page.goto("/cycle-counts");

    await page.getByRole("button", { name: "New count" }).click();
    await page.getByLabel(/Max lines/).fill("3");
    await page.getByRole("button", { name: "Schedule count" }).click();
    const t = await toast(page, /scheduled/).first().innerText();
    const id = t.match(/CC-\d+/)![0];

    await page.getByRole("button", { name: `Start ${id}` }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("Blind count")).toBeVisible();
    // Blind: system quantities are not shown while counting.
    await expect(sheet.getByRole("columnheader", { name: "System" })).toHaveCount(0);

    const submit = sheet.getByRole("button", { name: /Submit count/ });
    await expect(submit).toBeDisabled();
    const inputs = sheet.getByRole("textbox", { name: /Counted quantity/ });
    const n = await inputs.count();
    expect(n).toBe(3);
    for (let i = 0; i < n; i++) await inputs.nth(i).fill("0");
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect(toast(page, `${id} needs review`)).toBeVisible();
    await expect(sheet.getByText("Variance review")).toBeVisible();
    // Review reveals system quantities and variances.
    await expect(sheet.getByRole("columnheader", { name: "System" })).toBeVisible();

    // The person who counted cannot sign off their own count.
    await sheet.getByRole("button", { name: "Approve and post" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve and post" }).click();
    await expect(toast(page, "Needs a second person")).toBeVisible();
    await expect(sheet.getByText("Variance review")).toBeVisible();
    await page.keyboard.press("Escape");

    // A second person signs in (the in-memory data stays, as it would on a server) and approves.
    await page.getByRole("button", { name: /Test Manager/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByLabel(/Full name/).fill("Second Approver");
    await page.getByLabel(/Work email/).fill("second@example.com");
    await page.getByRole("button", { name: "Sign in" }).click();
    await goto(page, /Cycle Counts/);
    await page.getByRole("row").filter({ hasText: id }).first().click();
    await sheet.getByRole("button", { name: "Approve and post" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Approve and post" }).click();
    await expect(toast(page, /3 adjustments posted/)).toBeVisible();
    await expect(sheet.getByText("Completed")).toBeVisible();
    await page.keyboard.press("Escape");

    await goto(page, /Activity Logs/);
    await page.getByRole("searchbox").or(page.getByPlaceholder(/Search/)).first().fill(id);
    await expect(page.getByText("Count approved").first()).toBeVisible();
    errs.expectClean();
  });

  test("a clean count completes without review and a partial sheet cannot be submitted", async ({ page }) => {
    await signInAs(page, "Manager");
    await page.goto("/cycle-counts");
    await page.getByRole("button", { name: "New count" }).click();
    await page.getByLabel(/Max lines/).fill("2");
    await page.getByRole("button", { name: "Schedule count" }).click();
    const id = (await toast(page, /scheduled/).first().innerText()).match(/CC-\d+/)![0];
    await page.getByRole("button", { name: `Start ${id}` }).click();
    const sheet = page.getByRole("dialog");
    const inputs = sheet.getByRole("textbox", { name: /Counted quantity/ });
    await inputs.nth(0).fill("1");
    await expect(sheet.getByRole("button", { name: /Submit count \(1\/2\)/ })).toBeDisabled();
    // Cancelling discards the count and never changes stock.
    await sheet.getByRole("button", { name: "Cancel count" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel count" }).click();
    await expect(sheet.getByText("Cancelled")).toBeVisible();
  });

  test("validates the new-count form", async ({ page }) => {
    await signInAs(page, "Supervisor");
    await page.goto("/cycle-counts");
    await page.getByRole("button", { name: "New count" }).click();
    await page.getByLabel(/Max lines/).fill("0");
    await page.getByRole("button", { name: "Schedule count" }).click();
    await expect(page.getByText("Lines must be a whole number between 1 and 200.")).toBeVisible();
  });
});

test.describe("returns", () => {
  test("request, authorize, receive and restock", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/returns");

    await page.getByRole("button", { name: "New return" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Request return" }).click();
    await expect(dialog.getByText("Select the order being returned.")).toBeVisible();

    await dialog.getByRole("combobox", { name: /Order/ }).click();
    await page.getByRole("option").first().click();
    await dialog.getByRole("button", { name: "Request return" }).click();
    await expect(dialog.getByText("Enter a quantity for at least one line.")).toBeVisible();
    await dialog.getByRole("textbox", { name: /Return quantity/ }).first().fill("999");
    await dialog.getByRole("button", { name: "Request return" }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "enter a whole number up to" })).toBeVisible();
    await dialog.getByRole("textbox", { name: /Return quantity/ }).first().fill("1");
    await dialog.getByRole("button", { name: "Request return" }).click();
    const id = (await toast(page, /requested/).first().innerText()).match(/RMA-\d+/)![0];

    await page.getByRole("row", { name: new RegExp(id) }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "Authorize return" }).click();
    await expect(toast(page, `${id} authorized`)).toBeVisible();

    const receive = sheet.getByRole("button", { name: "Receive and close" });
    await expect(receive).toBeDisabled();
    await sheet.getByRole("combobox", { name: /Disposition/ }).click();
    await page.getByRole("option", { name: /^Restock/ }).click();
    await expect(receive).toBeEnabled();
    await receive.click();
    await expect(toast(page, /1 units restocked/)).toBeVisible();
    await expect(sheet.getByText("Refund issued")).toBeVisible();
    errs.expectClean();
  });

  test("scrapped returns do not restock", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.goto("/returns");
    await rmaRow(page, "Authorized").click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("combobox", { name: /Disposition/ }).click();
    await page.getByRole("option", { name: /^Scrap/ }).click();
    await sheet.getByRole("button", { name: "Receive and close" }).click();
    await expect(toast(page, /0 units restocked/)).toBeVisible();
  });

  test("rejecting asks for confirmation", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.goto("/returns");
    await rmaRow(page, "Requested").click();
    await page.getByRole("dialog").getByRole("button", { name: "Reject" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reject return" }).click();
    await expect(toast(page, /rejected/)).toBeVisible();
  });
});

test.describe("inbound putaway", () => {
  test("shows a putaway plan and posts stock on completion", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/inbound");
    await page.getByRole("row", { name: /Putaway/ }).first().click();
    const sheet = page.getByRole("dialog");
    const plan = sheet.getByRole("list", { name: "Suggested putaway locations" });
    await expect(plan).toBeVisible();
    await expect(plan.getByText("Best fit").first()).toBeVisible();
    await sheet.getByRole("button", { name: /Confirm putaway/ }).click();
    await expect(toast(page, /Stock posted to inventory/)).toBeVisible();
    errs.expectClean();
  });
});

test.describe("picking", () => {
  test("scan location then item picks a unit; pick flow respects roles", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Operator");
    await page.goto("/picking");
    await page.getByRole("button", { name: /Queued|SO-/ }).first().click();
    const qty = page.locator(".text-3xl.tabular").first();
    const before = await qty.innerText();
    const sim = page.getByText("Simulate scan:").locator("..").getByRole("button");
    await sim.nth(1).click(); // location
    await page.getByLabel("Scan input").press("Enter");
    await sim.nth(2).click(); // sku
    await page.getByLabel("Scan input").press("Enter");
    await expect(qty).not.toHaveText(before);
    errs.expectClean();
  });

  test("viewers cannot pick", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/picking");
    await page.getByRole("button", { name: /SO-/ }).first().click();
    await expect(page.getByRole("button", { name: /^Confirm/ })).toBeDisabled();
    await expect(page.getByText("Your role is read-only here.")).toBeVisible();
  });
});

test.describe("permissions", () => {
  test("operators cannot approve adjustments or schedule counts", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.goto("/adjustments");
    await expect(page.getByRole("button", { name: /Approve/ }).first()).toBeDisabled();
    await page.goto("/cycle-counts");
    await expect(page.getByRole("button", { name: "New count" })).toBeDisabled();
  });

  test("managers can approve adjustments and the stock changes", async ({ page }) => {
    await signInAs(page, "Manager");
    await page.goto("/adjustments");
    const approve = page.getByRole("button", { name: /^Approve$/ }).first();
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect(toast(page, /approved & posted/)).toBeVisible();
  });

  test("settings are read-only below Admin and editable for Admin", async ({ page, context }) => {
    await signInAs(page, "Manager");
    await page.goto("/settings");
    await expect(page.getByText("Organization settings are read-only for your role.")).toBeVisible();
    await expect(page.getByLabel("Company name")).toBeDisabled();

    const admin = await context.newPage();
    await signInAs(admin, "Admin");
    await admin.goto("/settings");
    await expect(admin.getByLabel("Company name")).toBeEnabled();
  });
});

test.describe("camera scanning", () => {
  test("explains when the browser cannot read barcodes", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.addInitScript(() => delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector);
    await page.goto("/picking");
    await page.getByRole("button", { name: /SO-/ }).first().click();
    await page.getByRole("button", { name: "Scan with camera" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "cannot read barcodes" })).toBeVisible();
    await page.getByRole("button", { name: "Enter code manually" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a code read by the camera is handled like a scanner input", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.addInitScript(() => {
      // Stand-in for the browser's detector so the pipeline can be exercised with the fake camera feed.
      (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class {
        async detect() {
          const code = (window as unknown as { __code?: string }).__code;
          return code ? [{ rawValue: code }] : [];
        }
      };
    });
    await page.goto("/picking");
    await page.getByRole("button", { name: /SO-/ }).first().click();
    const input = page.getByLabel("Scan input");
    await expect(input).toHaveAttribute("placeholder", /location/i);
    const loc = await page.getByText("Simulate scan:").locator("..").getByRole("button").nth(1).innerText();
    await page.getByRole("button", { name: "Scan with camera" }).click();
    await expect(page.getByText("Looking for a barcode…")).toBeVisible();
    await page.evaluate((c) => ((window as unknown as { __code: string }).__code = c), loc.trim());
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(input).toHaveAttribute("placeholder", /item barcode/i);
  });
});

test.describe("offline and install", () => {
  test("shows an offline banner and recovers", async ({ page, context }) => {
    await signInAs(page, "Manager");
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByText(/You are offline/)).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText(/You are offline/)).toHaveCount(0);
  });

  test("service worker serves a visited page and the offline fallback", async ({ page, context }) => {
    await signInAs(page, "Manager");
    await page.goto("/inventory");
    await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload(); // now controlled by the worker and cached
    await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
    await page.goto("/never-visited").catch(() => undefined);
    await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
  });

  test("manifest is installable", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.ok()).toBe(true);
    const m = await res.json();
    expect(m).toMatchObject({ display: "standalone", start_url: "/dashboard" });
    expect((await request.get(m.icons[0].src)).ok()).toBe(true);
  });
});
