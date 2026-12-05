import { expect, test, type Page } from "@playwright/test";
import { api, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

type Item = { id: string; kind: string; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> };
type Layout = { layout: { widthM: number; heightM: number; gridM: number; revision: number }; items: Item[]; background: unknown };

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function screenOf(page: Page, xm: number, ym: number) {
  const t = await page.locator("[data-testid=plan-canvas] svg > g").first().getAttribute("transform");
  const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(t ?? "")!;
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  return { x: box.x + Number(m[1]) + xm * Number(m[3]), y: box.y + Number(m[2]) + ym * Number(m[3]), k: Number(m[3]) };
}
async function drag(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x1, y1, { steps: 8 }); await page.mouse.up();
}
async function open(page: Page) {
  await page.setViewportSize({ width: 1400, height: 1300 });
  await signIn(page, "Manager");
  await page.getByRole("link", { name: /^Locations/ }).first().click();
  await expect(page.getByTestId("plan-canvas")).toBeVisible();
}
async function restore(mgr: Awaited<ReturnType<typeof api>>, cur: Layout) {
  const now = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const r = await mgr.ctx.put(`/sites/${mgr.siteId}/layout`, { data: { revision: now.layout.revision, widthM: cur.layout.widthM, heightM: cur.layout.heightM, gridM: cur.layout.gridM, items: cur.items } });
  expect(r.status()).toBe(200);
}

test("a rack repeated into back-to-back rows, selected together, aligned and saved", async ({ page }) => {
  const mgr = await api("Manager");
  const before = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const H = before.layout.heightM;
  await open(page);
  await page.getByRole("button", { name: /Edit plan/ }).click();
  await page.getByTestId("plan-canvas").scrollIntoViewIfNeeded();

  await page.getByRole("button", { name: "Rack", exact: true }).click();
  const r0 = await screenOf(page, 3, H - 12);
  await drag(page, r0.x, r0.y, r0.x + 10.8 * r0.k, r0.y + 1.2 * r0.k);
  await expect(page.getByTestId("item-editor")).toBeVisible();

  await page.getByRole("button", { name: "Repeat as rows…" }).click();
  await page.getByLabel("Rows", { exact: true }).fill("4");
  await page.getByLabel("Rows", { exact: true }).press("Enter");
  await expect(page.getByTestId("repeat-preview")).toContainText("3 new racks");
  await page.getByRole("button", { name: /^Add 3 racks/ }).click();
  await expect(page.getByTestId("multi-editor")).toContainText("3 shapes selected");

  // Add the original rack to the selection with shift-click, then line all four up on the left edge.
  const orig = await screenOf(page, 3 + 5.4, H - 12 + 0.6);
  await page.keyboard.down("Shift");
  await page.mouse.click(orig.x, orig.y);
  await page.keyboard.up("Shift");
  await expect(page.getByTestId("multi-editor")).toContainText("4 shapes selected");
  await page.getByRole("button", { name: "Align left" }).click();
  await page.screenshot({ path: "test-results/floor-plan-repeat.png" });

  await page.getByRole("button", { name: /Save plan/ }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Plan saved" }).first()).toBeVisible();
  const after = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const added = after.items.filter((i) => !before.items.some((x) => x.id === i.id));
  expect(added).toHaveLength(4);
  expect(new Set(added.map((i) => i.x)).size).toBe(1);
  expect(new Set(added.map((i) => i.props.prefix)).size).toBe(4);
  // Back to back: two touching rows, an aisle, two more touching rows.
  const ys = added.map((i) => i.y).sort((p, q) => p - q);
  expect(ys[1] - ys[0]).toBeCloseTo(added[0].h, 1);
  expect(ys[2] - ys[1]).toBeGreaterThan(added[0].h + 2);
  await restore(mgr, before);
  mgr.dispose();
});

test("a big plan shows a minimap, jumps to a zone and switches to picking activity", async ({ page }) => {
  const mgr = await api("Manager");
  const cur = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const racks: Item[] = Array.from({ length: 150 }, (_, n) => ({
    id: crypto.randomUUID(), kind: "rack", x: 2 + (n % 10) * 13, y: cur.layout.heightM + 2 + Math.floor(n / 10) * 3, w: 12, h: 1.2, label: `X${n}`,
    props: { prefix: `X${n}`, bays: 12, levels: 4, type: "pallet", capacity: 480 },
  }));
  const res = await mgr.ctx.put(`/sites/${mgr.siteId}/layout`, { data: { revision: cur.layout.revision, widthM: 140, heightM: cur.layout.heightM + 50, gridM: cur.layout.gridM, items: [...cur.items, ...racks] } });
  expect(res.status(), await res.text()).toBe(200);

  await open(page);
  await expect(page.getByTestId("plan-minimap")).toBeVisible();
  const k0 = (await screenOf(page, 0, 0)).k;

  await page.getByLabel("Go to zone").selectOption({ index: 1 });
  await expect.poll(async () => (await screenOf(page, 0, 0)).k).toBeGreaterThan(k0);

  await page.getByRole("button", { name: /Picking activity/ }).click();
  await expect(page.getByTestId("activity-legend")).toBeVisible();
  await expect(page.getByTestId("activity-legend")).not.toContainText("Loading");
  await page.screenshot({ path: "test-results/floor-plan-activity.png" });
  await page.getByRole("button", { name: /How full/ }).click();
  await expect(page.getByText("Occupancy", { exact: true })).toBeVisible();

  // Clicking the overview moves the view.
  const mm = (await page.getByTestId("plan-minimap").boundingBox())!;
  const before = await screenOf(page, 0, 0);
  await page.mouse.click(mm.x + mm.width * 0.9, mm.y + mm.height * 0.9);
  await expect.poll(async () => (await screenOf(page, 0, 0)).x).not.toBe(before.x);
  // Rubber band: edit mode, drag across the first rows of the added racks.
  await page.getByRole("button", { name: /Edit plan/ }).click();
  await page.getByTestId("plan-canvas").scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Fit plan to screen" }).click();
  await page.waitForTimeout(200);
  const a = await screenOf(page, 0.5, cur.layout.heightM + 1), b = await screenOf(page, 139, cur.layout.heightM + 9);
  await drag(page, a.x, a.y, b.x, b.y);
  await expect(page.getByTestId("multi-editor")).toContainText(/\d+ shapes selected/);
  const n = Number(/(\d+) shapes selected/.exec(await page.getByTestId("multi-editor").innerText())![1]);
  expect(n).toBeGreaterThanOrEqual(30);
  await page.getByRole("button", { name: "Discard" }).click();
  await restore(mgr, cur);
  mgr.dispose();
});

test("a picture of the building can sit under the plan and be taken away", async ({ page }) => {
  const mgr = await api("Manager");
  const cur = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  await open(page);
  await page.getByRole("button", { name: /Edit plan/ }).click();
  await page.getByLabel("Background picture file").setInputFiles({ name: "building.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Picture added" }).first()).toBeVisible();
  await expect(page.locator("[data-testid=plan-canvas] svg image")).toHaveCount(1);
  await expect(page.getByLabel("Picture opacity")).toBeVisible();
  const served = await mgr.ctx.get(`/sites/${mgr.siteId}/layout/background`);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/png");

  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator("[data-testid=plan-canvas] svg image")).toHaveCount(0);
  expect((await mgr.ctx.get(`/sites/${mgr.siteId}/layout/background`)).status()).toBe(404);
  await page.getByRole("button", { name: "Discard" }).click();
  await restore(mgr, cur);
  mgr.dispose();
});
