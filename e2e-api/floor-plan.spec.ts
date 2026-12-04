import { expect, test, type Page } from "@playwright/test";
import { api, expectToast, go, signIn, uniq } from "./helpers";

test.describe.configure({ mode: "serial" });

type Layout = { layout: { widthM: number; heightM: number; gridM: number; revision: number }; items: { id: string; kind: string; x: number; y: number; w: number; h: number; props: Record<string, unknown> }[]; placements: { locationId: string; itemId: string; bay: number; level: number }[] };

async function openPlan(page: Page, role: "Viewer" | "Manager") {
  await signIn(page, role);
  await go(page, /^Locations/);
  await expect(page.getByTestId("plan-canvas")).toBeVisible();
}

/** Where a point of the plan (in metres) is on screen, read from the drawing's own transform. */
async function screenOf(page: Page, xm: number, ym: number) {
  const t = await page.locator("[data-testid=plan-canvas] svg > g").first().getAttribute("transform");
  const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(t ?? "")!;
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  const [tx, ty, k] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return { x: box.x + tx + xm * k, y: box.y + ty + ym * k, k };
}

test("the demo warehouse opens on a drawn plan, with stock on it", async ({ page }) => {
  await openPlan(page, "Viewer");
  await expect(page.getByTestId("plan-summary")).toBeVisible();
  await expect(page.getByTestId("plan-summary")).toContainText("Locations placed");
  await expect(page.getByRole("button", { name: /Edit plan/ })).toHaveCount(0); // a viewer cannot edit
  await page.screenshot({ path: "test-results/floor-plan-view.png" });
});

test("clicking a bay shows its levels and what is stored there", async ({ page }) => {
  const mgr = await api("Manager");
  const plan = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const rack = plan.items.find((i) => i.kind === "rack" && String(i.props.prefix) === "A01")!;
  expect(rack).toBeTruthy();
  await openPlan(page, "Manager");
  const p = await screenOf(page, rack.x + 0.5 * (rack.w / Number(rack.props.bays)), rack.y + rack.h / 2);
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId("bay-inspector")).toBeVisible();
  await expect(page.getByTestId("bay-inspector")).toContainText("A01 · bay 1");
  await expect(page.getByTestId("bay-inspector").getByRole("button")).toHaveCount(Number(rack.props.levels));
  await page.screenshot({ path: "test-results/floor-plan-bay.png" });
  mgr.dispose();
});

test("a manager draws a rack, saves the plan, and creates its locations", async ({ page }) => {
  const code = `E${(Date.now() % 100000).toString(36).toUpperCase()}`.slice(0, 6);
  const mgr = await api("Manager");
  const before = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  await page.setViewportSize({ width: 1400, height: 1300 });
  await openPlan(page, "Manager");
  await page.getByRole("button", { name: /Edit plan/ }).click();
  await page.getByRole("button", { name: "Rack", exact: true }).click();
  await page.getByTestId("plan-canvas").scrollIntoViewIfNeeded();
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  // Draw in the bottom-left corner of the canvas: inside the plan, whatever else is there.
  const a = await screenOf(page, 4, before.layout.heightM - 4);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 12 * a.k, a.y + 1.2 * a.k, { steps: 6 });
  await page.mouse.up();
  const editor = page.getByTestId("item-editor");
  await expect(editor).toBeVisible();
  await editor.getByLabel("Code").fill(code);
  await editor.getByLabel("Levels").fill("2");
  await editor.getByLabel("Levels").press("Enter");
  await expect(editor).toContainText("locations, named");
  await page.screenshot({ path: "test-results/floor-plan-edit.png" });
  await page.getByRole("button", { name: /Save plan/ }).click();
  await expectToast(page, "Plan saved");
  await expect.poll(async () => (await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`)).items.some((i) => i.props.prefix === code)).toBe(true);
  const saved = (await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`)).items.find((i) => i.props.prefix === code)!;
  expect(saved.props.levels).toBe(2);
  expect(box.width).toBeGreaterThan(300);

  // Create its locations from the screen.
  await page.getByRole("button", { name: /Edit plan/ }).click();
  const c = await screenOf(page, saved.x + saved.w / 2, saved.y + saved.h / 2);
  await page.mouse.click(c.x, c.y);
  await expect(page.getByTestId("item-editor")).toContainText(code === "" ? "" : "locations, named");
  await page.getByTestId("item-editor").getByRole("button", { name: /Create the locations/ }).click();
  await expectToast(page, /locations? created/);
  const bays = Number(saved.props.bays);
  await expect.poll(async () => (await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`)).placements.filter((p) => p.itemId === saved.id).length).toBe(bays * 2);
  mgr.dispose();
});

test("leaving the editor without saving discards the drawing", async ({ page }) => {
  const mgr = await api("Manager");
  const before = (await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`)).items.length;
  await openPlan(page, "Manager");
  await page.getByRole("button", { name: /Edit plan/ }).click();
  await page.getByRole("button", { name: "Zone", exact: true }).click();
  const a = await screenOf(page, 6, 6);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 8 * a.k, a.y + 5 * a.k, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("item-editor")).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: /Edit plan/ })).toBeVisible();
  expect((await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`)).items).toHaveLength(before);
  mgr.dispose();
  void uniq;
});
