import { expect, test, type Page } from "@playwright/test";
import { api, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

type Item = { id: string; kind: string; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> };
type Layout = { layout: { widthM: number; heightM: number; gridM: number; revision: number }; items: Item[] };

async function screenOf(page: Page, xm: number, ym: number) {
  const t = await page.locator("[data-testid=plan-canvas] svg > g").first().getAttribute("transform");
  const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(t ?? "")!;
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  return { x: box.x + Number(m[1]) + xm * Number(m[3]), y: box.y + Number(m[2]) + ym * Number(m[3]), k: Number(m[3]) };
}

async function drag(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x1, y1, { steps: 8 }); await page.mouse.up();
}

async function edit(page: Page) {
  await page.setViewportSize({ width: 1400, height: 1300 });
  await signIn(page, "Manager");
  await page.getByRole("link", { name: /^Locations/ }).first().click();
  await expect(page.getByTestId("plan-canvas")).toBeVisible();
  await page.getByRole("button", { name: /Edit plan/ }).click();
  await page.getByTestId("plan-canvas").scrollIntoViewIfNeeded();
}

test("every drawing tool, move, resize, undo, redo, duplicate, delete and save", async ({ page }) => {
  const mgr = await api("Manager");
  const before = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const H = before.layout.heightM;
  await edit(page);

  // Free space at the bottom: draw a zone, a wall, a label and a rack.
  const z = await screenOf(page, 3, H - 12);
  await page.getByRole("button", { name: "Zone", exact: true }).click();
  await drag(page, z.x, z.y, z.x + 20 * z.k, z.y + 8 * z.k);
  await expect(page.getByTestId("item-editor")).toBeVisible();

  await page.getByRole("button", { name: "Wall", exact: true }).click();
  await drag(page, z.x, z.y + 10 * z.k, z.x + 15 * z.k, z.y + 10 * z.k);
  await page.getByRole("button", { name: "Label", exact: true }).click();
  const l = await screenOf(page, 30, H - 10);
  await page.mouse.click(l.x, l.y);
  await page.getByRole("button", { name: "Rack", exact: true }).click();
  const r0 = await screenOf(page, 30, H - 6);
  await drag(page, r0.x, r0.y, r0.x + 10 * r0.k, r0.y + 1.2 * r0.k);
  await page.screenshot({ path: "test-results/floor-plan-tools-1.png" });

  // Undo walks back through the drawing, redo brings it forward.
  const undo = page.getByRole("button", { name: "Undo" }), redo = page.getByRole("button", { name: "Redo" });
  await expect(undo).toBeEnabled();
  await undo.click(); await undo.click();
  await expect(redo).toBeEnabled();
  await redo.click(); await redo.click();
  await expect(redo).toBeDisabled();

  // Move the rack by dragging it, then resize it from a corner handle.
  const rackStart = await screenOf(page, 35, H - 5.4);
  await drag(page, rackStart.x, rackStart.y, rackStart.x + 5 * rackStart.k, rackStart.y - 2 * rackStart.k);
  const handle = page.locator("[data-handle=se]").first();
  await expect(handle).toBeVisible();
  const hb = (await handle.boundingBox())!;
  await drag(page, hb.x + hb.width / 2, hb.y + hb.height / 2, hb.x + hb.width / 2 + 3 * rackStart.k, hb.y + hb.height / 2);

  // Keyboard: duplicate then delete the copy.
  await page.keyboard.press("Control+d");
  await page.keyboard.press("Delete");
  await page.screenshot({ path: "test-results/floor-plan-tools-2.png" });

  await page.getByRole("button", { name: /Save plan/ }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Plan saved" }).first()).toBeVisible();
  const after = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const added = after.items.filter((i) => !before.items.some((b) => b.id === i.id));
  expect(added.map((i) => i.kind).sort()).toEqual(["label", "rack", "wall", "zone"]);
  const rack = added.find((i) => i.kind === "rack")!;
  expect(rack.w).toBeGreaterThan(10); // resized wider than drawn
  expect(rack.y).toBeLessThan(H - 5); // moved up
  // Nothing outside the drawing, and nothing of the existing plan disturbed.
  for (const i of after.items) { expect(i.x).toBeGreaterThanOrEqual(0); expect(i.x + i.w).toBeLessThanOrEqual(after.layout.widthM + 0.01); expect(i.y + i.h).toBeLessThanOrEqual(after.layout.heightM + 0.01); }
  for (const b of before.items) expect(after.items.find((i) => i.id === b.id)).toMatchObject({ x: b.x, y: b.y, w: b.w, h: b.h });
  mgr.dispose();
});

test("a plan with hundreds of racks still opens and responds quickly", async ({ page }) => {
  const mgr = await api("Manager");
  const cur = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  // 120 extra racks of 12 bays x 5 levels = 7,200 slots (more than the whole big demo set).
  const racks: Item[] = Array.from({ length: 120 }, (_, n) => ({
    id: crypto.randomUUID(), kind: "rack", x: 2 + (n % 8) * 14, y: cur.layout.heightM + 2 + Math.floor(n / 8) * 3, w: 12, h: 1.2, label: `X${n}`,
    props: { prefix: `X${n}`, bays: 12, levels: 5, type: "pallet", capacity: 480 },
  }));
  const res = await mgr.ctx.put(`/sites/${mgr.siteId}/layout`, { data: { revision: cur.layout.revision, widthM: 140, heightM: cur.layout.heightM + 50, gridM: cur.layout.gridM, items: [...cur.items, ...racks] } });
  expect(res.status(), await res.text()).toBe(200);

  const t0 = Date.now();
  await page.setViewportSize({ width: 1400, height: 1300 });
  await signIn(page, "Manager");
  await page.getByRole("link", { name: /^Locations/ }).first().click();
  await expect(page.getByTestId("plan-summary")).toBeVisible();
  const loaded = Date.now() - t0;
  const rects = await page.locator("[data-testid=plan-canvas] svg rect").count();

  // Zooming and panning must stay smooth: time a burst of wheel events.
  const box = (await page.getByTestId("plan-canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const t1 = Date.now();
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(100);
  const zoomMs = Date.now() - t1;
  await page.screenshot({ path: "test-results/floor-plan-big.png" });
  console.log(`BIG PLAN: loaded in ${loaded} ms, ${rects} svg rects, 20 zoom steps in ${zoomMs} ms`);
  expect(loaded).toBeLessThan(15_000);
  expect(zoomMs).toBeLessThan(5_000);

  // Put it back as it was.
  const now = await mgr.get<Layout>(`/sites/${mgr.siteId}/layout`);
  const back = await mgr.ctx.put(`/sites/${mgr.siteId}/layout`, { data: { revision: now.layout.revision, widthM: cur.layout.widthM, heightM: cur.layout.heightM, gridM: cur.layout.gridM, items: cur.items } });
  expect(back.status()).toBe(200);
  mgr.dispose();
});
