import { expect, test, type Page } from "@playwright/test";
import { api, email, freeStock, PASSWORD, signIn, uniq } from "./helpers";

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
  // Switching the handheld off ends the sessions opened on it: the cookie is dead, so the person is signed out...
  await expect(page).toHaveURL(/\/login/);
  // ...and signing in again from that handheld is refused, because its device key is no longer accepted.
  await page.getByLabel("Company").fill("demo");
  await page.getByLabel("Work email").fill(email("Operator"));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("device-locked").or(page.locator("[role=alert]").first())).toContainText(/switched off|no longer enrolled/);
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
  await page.getByRole("button", { name: "Print a test label" }).first().click();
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

test("a restarted handheld with no connection reopens from its saved copy, works, and is verified when the network returns", async ({ page, context }) => {
  const sup = await api("Supervisor");
  const src = await freeStock(sup, 5);
  await signIn(page, "Supervisor");
  // Without a PIN a device is never reopened offline: the person is asked for one on the home screen.
  await page.goto("/handheld");
  await page.getByTestId("pin-setup").click();
  await page.getByLabel("New PIN").fill("4821");
  await page.getByLabel("Repeat PIN").fill("4821");
  await page.getByRole("button", { name: "Save PIN" }).click();
  await expect(page.getByTestId("pin-setup")).toHaveCount(0);
  // The button is gone as soon as the form opens; the PIN is only kept once it has been worked out and written.
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem("wms.pin"))).toBe(true);
  await page.goto("/handheld/lookup");
  await scan(page, src.sku);
  await expect(page.getByText(src.locationCode).first()).toBeVisible(); // online first: the page and a copy of the data are saved
  // The first visit may happen before the service worker takes over; a second one is certain to be saved by it.
  await page.reload();
  await expect.poll(() => page.evaluate(async () => (await (await caches.open("stokka-pages-v3")).keys()).some((r) => new URL(r.url).pathname === "/handheld/lookup"))).toBe(true);
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((r) => { const q = indexedDB.open("stokka-offline"); q.onsuccess = () => { try { const g = q.result.transaction("snapshot").objectStore("snapshot").count(); g.onsuccess = () => r(!!g.result); g.onerror = () => r(false); } catch { r(false); } }; q.onerror = () => r(false); }))).toBe(true);

  await context.setOffline(true);
  await page.reload();
  // The same person, from this device's own copy, behind the PIN, flagged as unverified until the server answers.
  await expect(page).toHaveURL(/\/handheld\/lookup/);
  await expect(page.getByTestId("lock-screen")).toBeVisible();
  await page.getByLabel("PIN").fill("0000");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Wrong PIN" })).toBeVisible();
  await page.getByLabel("PIN").fill("4821");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("offline-session")).toBeVisible();
  await scan(page, src.sku);
  await expect(page.getByText(src.locationCode).first()).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByTestId("offline-session")).toBeHidden({ timeout: 30_000 });
  sup.dispose();
});

test("an Admin pushes settings and a command to an enrolled handheld, and it carries them out once", async ({ page }) => {
  const admin = await api("Admin");
  const name = uniq("RF");
  const made = await admin.post("/devices", { kind: "handheld", name });
  await signIn(page, "Operator");
  await page.goto("/handheld");
  await page.getByTestId("enroll-prompt").click();
  await page.getByLabel("Enrolment code").fill(made.body.enrollmentCode as string);
  await page.getByRole("button", { name: "Enrol", exact: true }).click();
  await expect(page.getByTestId("device-name")).toContainText(name);
  const id = (await admin.get<{ devices: { id: string; name: string }[] }>("/devices")).devices.find((d) => d.name === name)!.id;

  expect((await admin.ctx.put(`/devices/${id}/config`, { data: { scanner: { suffix: "Tab", prefix: "#", maxGapMs: 120 }, feedback: { vibrate: false } } })).ok()).toBeTruthy();
  await page.reload(); // a check-in on load picks the settings up
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("wms.scanner") ?? "{}"))).toMatchObject({ suffix: "Tab", prefix: "#", maxGapMs: 120 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("wms.scanFeedback") ?? "{}"))).toMatchObject({ vibrate: false });

  expect((await admin.ctx.post(`/devices/${id}/command`, { data: { command: "wipe" } })).ok()).toBeTruthy();
  await page.reload();
  await page.waitForURL(/\/login/, { timeout: 15_000 }); // signed out, and it forgot who it was
  expect(await page.evaluate(() => localStorage.getItem("wms.device"))).toBeNull();
  const row = (await admin.get<{ devices: { id: string; command: string | null }[] }>("/devices")).devices.find((d) => d.id === id)!;
  expect(row.command).toBeNull(); // done once, and the server knows
  admin.dispose();
});

test("an Admin adds an automation endpoint, refused unsafe addresses, and sees its secret once", async ({ page }) => {
  const admin = await api("Admin");
  const name = uniq("PTL");
  try {
    await signIn(page, "Admin");
    await page.goto("/settings");
    await page.getByRole("tab", { name: /Automation/ }).click();
    await page.getByRole("button", { name: "Add endpoint" }).click();
    await page.getByPlaceholder("PTL-ZONE-A").fill(name);
    await page.getByPlaceholder("https://controller.example.com/stokka").fill("http://127.0.0.1:9/stokka"); // refused on purpose: loopback is not allowed
    await page.getByRole("button", { name: "Add", exact: true }).click();
    // The server refuses an address it must never call; the dialog stays on the form.
    await expect(page.getByTestId("automation-secret")).toHaveCount(0);
    await page.getByPlaceholder("https://controller.example.com/stokka").fill("http://10.0.0.5/stokka");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByTestId("automation-secret")).toHaveValue(/.{16,}/);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("automation-endpoint").filter({ hasText: name })).toBeVisible();
  } finally {
    const list = await admin.get<{ endpoints: { id: string; name: string }[] }>("/automation/endpoints");
    for (const e of list.endpoints.filter((x) => x.name === name)) await admin.ctx.delete(`/automation/endpoints/${e.id}`);
    admin.dispose();
  }
});

test("an Admin adds a workflow in Settings, it is saved on the server, and can be switched off", async ({ page }) => {
  const admin = await api("Admin");
  const name = uniq("WF");
  try {
    await signIn(page, "Admin");
    await page.goto("/settings");
    await page.getByRole("tab", { name: /Automation/ }).click();
    await page.getByRole("button", { name: "Add workflow" }).click();
    await page.getByPlaceholder("Large write-offs").fill(name);
    await page.getByRole("button", { name: "Add condition" }).click();
    await page.getByRole("dialog").getByRole("spinbutton", { name: "Value" }).fill("999999999");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("workflow-row").filter({ hasText: name })).toBeVisible();
    const list = await admin.get<{ workflows: { id: string; name: string; event: string }[] }>("/workflows");
    const mine = list.workflows.find((w) => w.name === name)!;
    expect(mine.event).toBe("adjustment.approve");
    // Switch it off again from the screen.
    await page.getByTestId("workflow-row").filter({ hasText: name }).getByRole("button", { name: "Switch off" }).click();
    await expect.poll(async () => (await admin.get<{ workflows: { name: string; active: boolean }[] }>("/workflows")).workflows.find((w) => w.name === name)?.active).toBe(false);
  } finally {
    const list = await admin.get<{ workflows: { id: string; name: string }[] }>("/workflows");
    for (const w of list.workflows.filter((x) => x.name === name)) await admin.ctx.delete(`/workflows/${w.id}`);
    admin.dispose();
  }
});
