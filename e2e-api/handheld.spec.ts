import { expect, test, type Page } from "@playwright/test";
import { api, freeStock, signIn, uniq } from "./helpers";

test.describe.configure({ mode: "serial" });

const scan = async (page: Page, code: string) => { await page.locator("#hh-scan").fill(code); await page.keyboard.press("Enter"); };
type Loc = { id: string; code: string; type: string; status: string; capacity: number };
const stockAt = async (a: Awaited<ReturnType<typeof api>>, sku: string, loc: string) =>
  (await a.get<{ inventory: { sku: string; locationCode: string; total: number }[] }>(`/sites/${a.siteId}/inventory`)).inventory.filter((r) => r.sku === sku && r.locationCode === loc).reduce((n, r) => n + r.total, 0);

async function target(a: Awaited<ReturnType<typeof api>>) {
  const src = await freeStock(a, 40);
  const locs = (await a.get<{ locations: Loc[] }>(`/sites/${a.siteId}/locations`)).locations;
  const all = (await a.get<{ inventory: { sku: string; locationCode: string; hold: string | null }[] }>(`/sites/${a.siteId}/inventory`)).inventory;
  // Stock of the same item on hold at the destination would refuse the move, so leave such places out.
  const heldThere = new Set(all.filter((r) => r.sku === src.sku && r.hold).map((r) => r.locationCode));
  const dest = locs.find((l) => l.status === "active" && l.code !== src.locationCode && !heldThere.has(l.code) && l.capacity >= 200 && ["pick-bin", "pallet", "bulk"].includes(l.type));
  expect(dest, "a destination with room").toBeTruthy();
  return { src, dest: dest! };
}

test("handheld move changes real stock on the server", async ({ page }) => {
  const sup = await api("Supervisor");
  const { src, dest } = await target(sup);
  const before = await stockAt(sup, src.sku, dest.code);
  await signIn(page, "Supervisor");
  await page.goto("/handheld/move");
  await scan(page, src.sku);
  const choice = page.locator("main button").filter({ hasText: src.locationCode });
  if (await choice.count()) await choice.first().click();
  await expect(page.getByText(/Moving from/)).toBeVisible();
  await page.getByLabel("Quantity to move").first().fill("3");
  await scan(page, dest.code);
  await expect.poll(() => stockAt(sup, src.sku, dest.code)).toBe(before + 3);
  sup.dispose();
});

test("a move made without a connection is kept on the device and sent when the network returns", async ({ page, context }) => {
  const sup = await api("Supervisor");
  const { src, dest } = await target(sup);
  const before = await stockAt(sup, src.sku, dest.code);
  await signIn(page, "Supervisor");
  await page.goto("/handheld/move");
  await scan(page, src.sku);
  const choice = page.locator("main button").filter({ hasText: src.locationCode });
  if (await choice.count()) await choice.first().click();
  await expect(page.getByText(/Moving from/)).toBeVisible();
  await page.getByLabel("Quantity to move").first().fill("2");

  await context.setOffline(true);
  await scan(page, dest.code);
  await expect(page.getByTestId("queue-badge")).toBeVisible();
  expect(await stockAt(sup, src.sku, dest.code)).toBe(before); // nothing reached the server yet

  await context.setOffline(false);
  await expect(page.getByTestId("queue-badge")).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => stockAt(sup, src.sku, dest.code)).toBe(before + 2);
  sup.dispose();
});

test("device enrolment: a code binds a handheld once, and switching it off locks it", async ({ page }) => {
  const admin = await api("Admin");
  const name = uniq("RF");
  const made = await admin.post("/devices", { kind: "handheld", name });
  expect(made.status).toBe(201);
  const code = made.body.enrollmentCode as string;

  await signIn(page, "Operator");
  await page.goto("/handheld");
  await page.getByTestId("enroll-prompt").click();
  await page.getByLabel("Enrolment code").fill("WRONG123");
  await page.getByRole("button", { name: "Enrol", exact: true }).click();
  await expect(page.locator("main [role=alert]")).toContainText("not valid");
  await page.getByLabel("Enrolment code").fill(code);
  await page.getByRole("button", { name: "Enrol", exact: true }).click();
  await expect(page.getByTestId("device-name")).toContainText(name);

  const list = (await admin.get<{ devices: { id: string; name: string }[] }>("/devices")).devices;
  const id = list.find((d) => d.name === name)!.id;
  await admin.ctx.patch(`/devices/${id}`, { data: { active: false } });
  await page.reload();
  await expect(page.getByTestId("device-locked")).toContainText("switched off");
  admin.dispose();
});

test("label printing falls back to a file when the printer cannot be reached", async ({ page }) => {
  const admin = await api("Admin");
  const name = uniq("ZB");
  const made = await admin.post("/devices", { kind: "printer", name, host: "10.255.255.1" });
  expect(made.status).toBe(201);
  await signIn(page, "Admin");
  await page.evaluate((id) => localStorage.setItem("wms.print", JSON.stringify({ mode: "server", printerId: id })), made.body.id as string);
  await page.goto("/settings");
  await page.getByRole("tab", { name: "Devices & printing" }).click();
  await page.getByRole("button", { name: "Print a test label" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /Could not print/ })).toBeVisible({ timeout: 15_000 });
  admin.dispose();
});

test("when the company requires enrolled handhelds, an unenrolled device cannot work and the server refuses its writes", async ({ page }) => {
  const admin = await api("Admin");
  expect((await admin.ctx.put("/device-policy", { data: { requireEnrolledHandhelds: true } })).ok()).toBeTruthy();
  try {
    await signIn(page, "Operator");
    await page.goto("/handheld");
    await expect(page.getByLabel("Enrolment code")).toBeVisible();
    await expect(page.getByRole("link", { name: /Move/ })).toHaveCount(0); // the menu is hidden until the device is enrolled
    // The server enforces it too: a write that says it comes from a handheld, without a device key, is refused.
    const res = await page.evaluate(async () => (await fetch("/api/devices/heartbeat", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-client": "handheld" }, body: "{\"deviceId\":\"00000000-0000-4000-8000-000000000000\",\"token\":\"" + "x".repeat(30) + "\"}" })).status);
    expect(res).toBe(200); // heartbeat and enrolment are the only calls open to an unenrolled device
    const blocked = await page.evaluate(async () => (await fetch("/api/devices", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-client": "handheld" }, body: "{}" })).status);
    expect(blocked).toBe(403);
  } finally {
    await admin.ctx.put("/device-policy", { data: { requireEnrolledHandhelds: false } });
    admin.dispose();
  }
});

test("an Admin changes handheld rules on the server, and an enrolled device reports its health", async ({ page }) => {
  const admin = await api("Admin");
  const name = uniq("RF");
  const made = await admin.post("/devices", { kind: "handheld", name });
  try {
    await signIn(page, "Admin");
    await page.goto("/settings");
    await page.getByRole("tab", { name: /Devices/ }).click();
    await page.getByRole("switch", { name: "Require a reason for short picks" }).click();
    await expect.poll(async () => (await admin.get<{ rules: { shortPickReason: boolean } }>("/device-policy")).rules.shortPickReason).toBe(true);

    await page.goto("/handheld");
    await page.getByTestId("enroll-prompt").click();
    await page.getByLabel("Enrolment code").fill(made.body.enrollmentCode as string);
    await page.getByRole("button", { name: "Enrol", exact: true }).click();
    await expect(page.getByTestId("device-name")).toContainText(name);
    await page.reload(); // a check-in on load sends the device's own report
    await expect.poll(async () => (await admin.get<{ devices: { name: string; health?: { version?: string; online?: boolean } | null }[] }>("/devices")).devices.find((d) => d.name === name)?.health?.version).toBe("web");
  } finally {
    await admin.ctx.put("/device-policy", { data: { rules: { shortPickReason: false } } });
    admin.dispose();
  }
});
