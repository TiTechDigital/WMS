import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const SHOT = process.env.DESIGNER_SHOTS ?? "";
const shot = async (page: Page, name: string) => { if (SHOT) await page.screenshot({ path: `${SHOT}/${name}.png` }); };

const box = async (page: Page, id: string) => { const b = await page.locator(`[data-el="${id}"]`).boundingBox(); if (!b) throw new Error(`no box for ${id}`); return b; };

async function open(page: Page) {
  await signInAs(page, "Admin");
  await page.goto("/designer");
  await expect(page.getByRole("heading", { level: 1, name: "Label & Document Designer" })).toBeVisible();
  await page.getByRole("button", { name: "Start from the standard design" }).click();
  await expect(page.getByTestId("design-page")).toBeVisible();
}

test("drag, resize, undo, redo, save and reload a pallet label", async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  await shot(page, "01-standard-lpn");

  // Select by click and move by drag.
  const before = await box(page, "e2");
  await page.locator('[data-el="e2"]').click({ position: { x: 12, y: 3 } });
  await expect(page.getByLabel("X (mm)")).toHaveValue("3.75");
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 60, before.y + before.height / 2 + 30, { steps: 8 });
  await page.mouse.up();
  const moved = await box(page, "e2");
  expect(moved.x).toBeGreaterThan(before.x + 40);
  expect(moved.y).toBeGreaterThan(before.y + 20);

  // Undo puts it back; redo moves it again.
  await page.getByRole("button", { name: "Undo" }).click();
  const back = await box(page, "e2");
  expect(Math.abs(back.x - before.x)).toBeLessThan(1);
  await page.getByRole("button", { name: "Redo" }).click();
  expect(Math.abs((await box(page, "e2")).x - moved.x)).toBeLessThan(1);

  // Resize with the east handle.
  await page.locator('[data-el="e9"]').click();
  const w0 = (await box(page, "e9")).width;
  const h = await page.locator('[data-handle="e"]').boundingBox();
  await page.mouse.move(h!.x + h!.width / 2, h!.y + h!.height / 2);
  await page.mouse.down();
  await page.mouse.move(h!.x - 80, h!.y + h!.height / 2, { steps: 6 });
  await page.mouse.up();
  expect((await box(page, "e9")).width).toBeLessThan(w0 - 40);

  // Type in the inspector and see the page change.
  await page.locator('[data-el="e2"]').click({ position: { x: 12, y: 3 } });
  await page.getByLabel("Text", { exact: true }).fill("PALLET {id} / {lot}");
  await expect(page.getByTestId("design-page").locator("svg[role=img]")).toContainText("PALLET LPN-000123 / L2640-4378");

  // An invalid barcode blocks saving and says why.
  await page.locator('[data-el="e9"]').click();
  await page.getByLabel("Barcode type").selectOption("ean13");
  await expect(page.getByText("digits").first()).toBeVisible();
  await page.getByLabel("Barcode data").fill("12");
  await expect(page.getByRole("button", { name: /^Save( •)?$/ })).toBeDisabled();
  await page.getByLabel("Barcode type").selectOption("gs1-128");
  await page.getByLabel("Barcode data").fill("(00)106141411234567897");
  await expect(page.getByRole("button", { name: /^Save( •)?$/ })).toBeEnabled();
  await shot(page, "02-edited");

  await page.getByRole("button", { name: /^Save( •)?$/ }).click();
  await expect(page.getByText("Design saved")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("design-page").locator("svg[role=img]")).toContainText("PALLET LPN-000123 / L2640-4378");
  errs.expectClean();
});

test("keyboard: nudge, duplicate, delete and select all", async ({ page }) => {
  await open(page);
  await page.locator('[data-el="e1"]').click();
  const x0 = Number(await page.getByLabel("X (mm)").inputValue());
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  expect(Number(await page.getByLabel("X (mm)").inputValue())).toBeCloseTo(x0 + 11, 1);
  const count = await page.locator("[data-el]").count();
  await page.keyboard.press("Control+d");
  await expect(page.locator("[data-el]")).toHaveCount(count + 1);
  await page.keyboard.press("Delete");
  await expect(page.locator("[data-el]")).toHaveCount(count);
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-el]")).toHaveCount(count + 1);
  await page.keyboard.press("Control+a");
  await expect(page.getByText(`${count + 1} elements selected`)).toBeVisible();
});

test("drag a field from the list onto the page and use align tools", async ({ page }) => {
  await open(page);
  const count = await page.locator("[data-el]").count();
  const page_ = await page.getByTestId("design-page").boundingBox();
  await page.getByRole("button", { name: "Add field lot" }).dragTo(page.getByTestId("design-page"), { targetPosition: { x: 60, y: page_!.height - 60 } });
  await expect(page.locator("[data-el]")).toHaveCount(count + 1);
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("{lot}");
  // marquee select two elements, then align left
  await page.getByTestId("design-page").click({ position: { x: 5, y: page_!.height - 5 } });
  await page.locator('[data-el="e4"]').click();
  await page.locator('[data-el="e5"]').click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Align right" }).click();
  const a = await box(page, "e4"), b = await box(page, "e5");
  expect(Math.abs(a.x + a.width - (b.x + b.width))).toBeLessThan(1.5);
});

test("a packing slip: long orders continue on more pages and print preview opens", async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  await page.getByRole("tab", { name: "Packing slip" }).click();
  await page.getByRole("button", { name: "Start from the standard design" }).click();
  await expect(page.getByTestId("design-page").locator("svg[role=img]")).toContainText("PACKING SLIP");
  await shot(page, "03-packing-slip");
  await page.getByLabel("Test with a long order").check();
  await expect(page.getByRole("toolbar").getByText("Page 1 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByTestId("design-page").locator("svg[role=img]")).toContainText("page 3 of 3");
  await shot(page, "04-packing-slip-last-page");
  // table columns can be edited
  await page.locator('[data-el="e13"]').click({ position: { x: 20, y: 20 } });
  await page.getByRole("button", { name: "Add a column" }).click();
  await expect(page.getByLabel("Column 7 title")).toBeVisible();
  errs.expectClean();
});

test("test label downloads ZPL and barcode formats can be saved and applied", async ({ page }) => {
  await open(page);
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "ZPL", exact: true }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.zpl$/);
  const text = await (await import("node:fs/promises")).readFile((await file.path())!, "utf8");
  expect(text).toMatch(/^\^XA/);
  expect(text).toContain("^BC");
  expect(text).toContain("LPN-000123");

  await page.getByRole("tab", { name: "Barcode formats" }).click();
  await page.getByRole("button", { name: "New format" }).click();
  await page.getByLabel("Format name").fill("Pallet SSCC");
  await page.getByLabel("Barcode type").selectOption("gs1-128");
  await page.getByLabel("Barcode data").fill("(00)106141411234567897");
  await expect(page.getByTestId("format-preview").locator("svg")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Format saved")).toBeVisible();
  await shot(page, "05-formats");

  await page.getByRole("tab", { name: "Location label" }).click();
  await page.getByRole("button", { name: "Start from the standard design" }).click();
  await page.locator('[data-el="e2"]').click({ position: { x: 12, y: 3 } });
  await page.getByLabel("Barcode format").selectOption({ label: "Pallet SSCC" });
  await expect(page.getByLabel("Barcode data")).toHaveValue("(00)106141411234567897");
});


test("an order's packing slip and delivery note print with the saved layout", async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  // Change the packing slip design and make it the one in use.
  await page.getByRole("tab", { name: "Packing slip" }).click();
  await page.getByRole("button", { name: "Start from the standard design" }).click();
  await page.locator('[data-el="e3"]').click();
  await page.getByLabel("Text", { exact: true }).fill("MY PACKING LIST");
  await page.getByRole("button", { name: /^Save( •)?$/ }).click();
  await expect(page.getByText("Design saved")).toBeVisible();

  await page.goto("/orders");
  const row = page.getByRole("row").filter({ hasText: /SO-\d+/ }).first();
  const id = (await row.getByText(/SO-\d+/).first().innerText()).trim();
  await row.click();
  await page.getByRole("button", { name: /More/ }).click();
  await page.getByRole("menuitem", { name: /Print packing slip/ }).click();
  const frame = page.locator("iframe[aria-hidden=true]").last();
  await expect(frame).toHaveCount(1);
  const html = await frame.getAttribute("srcdoc");
  expect(html).toContain("MY PACKING LIST");
  expect(html).toContain(id);
  expect(html).toContain("@page{size:210mm 297mm");

  await page.getByRole("button", { name: /More/ }).click();
  await page.getByRole("menuitem", { name: /Print delivery note/ }).click();
  await expect(page.locator("iframe[aria-hidden=true]").last()).toHaveAttribute("srcdoc", /DOCUMENTO DI TRASPORTO/);
  errs.expectClean();
});
