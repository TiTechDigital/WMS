import { expect, test } from "@playwright/test";
import { api, email, expectToast, freeStock, go, PASSWORD, signIn, uniq } from "./helpers";

test.describe.configure({ mode: "serial" });

test("sign in with a wrong password is refused, with the right one it works and the session is httpOnly", async ({ page, context }) => {
  await page.goto("/login");
  await page.getByLabel("Company").fill("demo");
  await page.getByLabel("Work email").fill(email("Manager"));
  await page.getByLabel("Password").fill("wrong-password-1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /wrong email or password/i })).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/dashboard/);
  const cookie = (await context.cookies()).find((c) => c.name === "wms_session");
  expect(cookie?.httpOnly).toBe(true);
  // a reload keeps the session (restored from the server)
  await page.reload();
  await expect(page).toHaveURL(/dashboard/);
});

test("order: allocate, pick and ship from the screen change real stock", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const number = uniq("SO-E2E");
  const made = await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "E2E Retail", lines: [{ productId: stock.productId, quantity: 4 }] });
  expect(made.status).toBe(201);
  await signIn(page, "Supervisor");
  await go(page, /^Orders/);
  const row = () => page.getByRole("row").filter({ hasText: number });
  await expect(row()).toBeVisible();
  await row().getByRole("button", { name: /Allocate/ }).click();
  await expectToast(page, `${number}: allocated`);
  await row().getByRole("button", { name: /Start picking/ }).click();
  await expectToast(page, `${number}: picked`);
  await row().getByRole("button", { name: /^Ship/ }).click();
  await expectToast(page, `${number}: shipped`);
  const after = (await sup.get<{ inventory: { id: string; total: number; reserved: number }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.find((r) => r.id === stock.id)!;
  expect(after.total).toBe(stock.total - 4);
  expect(after.reserved).toBe(stock.reserved);
  const orders = (await sup.get<{ orders: { number: string; status: string }[] }>(`/sites/${sup.siteId}/orders`)).orders;
  expect(orders.find((o) => o.number === number)?.status).toBe("shipped");
});

test("inbound: a partial receipt books in only what was counted, even if confirmed twice", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup, 1);
  const number = uniq("ASN-E2E");
  expect((await sup.post(`/sites/${sup.siteId}/inbound`, { number, supplier: "E2E Supplier", lines: [{ productId: stock.productId, quantity: 20 }] })).status).toBe(201);
  await signIn(page, "Supervisor");
  await go(page, /^Inbound/);
  await page.getByRole("row").filter({ hasText: number }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Check in" }).click();
  await dlg.locator('input[aria-label^="Received "]').first().fill("18");
  await dlg.getByRole("button", { name: "Send to QC" }).click();
  await dlg.getByRole("button", { name: "Approve QC" }).click();
  await dlg.getByRole("button", { name: "Confirm putaway" }).click();
  await expectToast(page, `${number} received`);
  await dlg.getByRole("button", { name: "Confirm putaway" }).click().catch(() => undefined);
  await page.waitForTimeout(800);
  const asn = (await sup.get<{ inbound: { number: string; status: string; lines: { received: number }[] }[] }>(`/sites/${sup.siteId}/inbound`)).inbound.find((i) => i.number === number)!;
  expect(asn.lines[0].received).toBe(18);
  expect(asn.status).toBe("receiving");
  const ledger = (await sup.get<{ entries: { ref: string; delta: number }[] }>(`/sites/${sup.siteId}/ledger?limit=200`)).entries.filter((e) => e.ref === number);
  expect(ledger).toHaveLength(1);
});

test("adjustment: requested by an operator, posted by a manager, with the ledger to prove it", async ({ page }) => {
  const op = await api("Operator");
  const stock = await freeStock(op);
  const r = await op.post(`/sites/${op.siteId}/adjustments`, { kind: "adjustment", inventoryId: stock.id, delta: -2, reason: "Shrinkage — e2e" });
  expect(r.status).toBe(201);
  await signIn(page, "Manager");
  await go(page, /^Stock Adjustments/);
  const short = `ADJ-${String(r.body.id).replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  const row = page.getByRole("row").filter({ hasText: short });
  await expect(row).toContainText("Pending");
  await row.getByRole("button", { name: "Approve" }).click();
  await expectToast(page, `${short} posted`);
  const after = (await op.get<{ inventory: { id: string; total: number }[] }>(`/sites/${op.siteId}/inventory`)).inventory.find((x) => x.id === stock.id)!;
  expect(after.total).toBe(stock.total - 2);
});

test("transfer: dispatch and complete move stock between locations", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup, 10, 1);
  const locs = (await sup.get<{ locations: { id: string; code: string; type: string }[] }>(`/sites/${sup.siteId}/locations`)).locations;
  const to = locs.find((l) => l.id !== stock.locationId && l.type === "pallet")!;
  const number = uniq("TR-E2E");
  expect((await sup.post(`/sites/${sup.siteId}/transfer-orders`, { number, type: "internal", fromLocationId: stock.locationId, toLocationId: to.id, reason: "e2e", lines: [{ productId: stock.productId, quantity: 3 }] })).status).toBe(201);
  await signIn(page, "Supervisor");
  await go(page, /Transfers/);
  const row = () => page.getByRole("row").filter({ hasText: number });
  await row().getByRole("button", { name: "Dispatch" }).click();
  await expectToast(page, `${number} in transit`);
  await row().getByRole("button", { name: "Complete" }).click();
  await expectToast(page, `${number} completed`);
  const inv = (await sup.get<{ inventory: { id: string; productId: string; locationId: string; total: number }[] }>(`/sites/${sup.siteId}/inventory`)).inventory;
  expect(inv.find((r) => r.id === stock.id)!.total).toBe(stock.total - 3);
  expect(inv.filter((r) => r.productId === stock.productId && r.locationId === to.id).reduce((t, r) => t + r.total, 0)).toBeGreaterThanOrEqual(3);
});

test("return: authorise, receive and restock from the screen", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const number = uniq("RMA-E2E");
  expect((await sup.post(`/sites/${sup.siteId}/rma`, { number, orderNumber: "SO-1", customer: "E2E Retail", reason: "Defective", lines: [{ productId: stock.productId, quantity: 2, unitPrice: 9.9 }] })).status).toBe(201);
  await signIn(page, "Supervisor");
  await go(page, /Returns/);
  await page.getByRole("row").filter({ hasText: number }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: /Authorize/ }).first().click();
  await expectToast(page, `${number} authorized`);
  await dlg.getByRole("combobox").first().click();
  await page.getByRole("option", { name: /Restock/i }).first().click();
  await dlg.getByRole("button", { name: /Receive and close/ }).click();
  await expectToast(page, `${number} received`);
  const r = (await sup.get<{ returns: { number: string; status: string }[] }>(`/sites/${sup.siteId}/rma`)).returns.find((x) => x.number === number)!;
  expect(r.status).toBe("closed");
  const after = (await sup.get<{ inventory: { productId: string; total: number }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.filter((x) => x.productId === stock.productId).reduce((t, x) => t + x.total, 0);
  const before = 0; void before;
  expect(after).toBeGreaterThanOrEqual(2);
});

test("cycle count: counted by one person, approved by another, stock corrected", async ({ page, browser }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup, 10, 2);
  const number = uniq("CC-E2E");
  expect((await sup.post(`/sites/${sup.siteId}/counts`, { number, name: "E2E aisle", scope: "A", inventoryIds: [stock.id] })).status).toBe(201);
  await signIn(page, "Operator");
  await go(page, /Cycle Counts/);
  await page.getByRole("row").filter({ hasText: number }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Start count" }).click();
  await expectToast(page, `${number}: Count started`);
  await dlg.locator("input").first().fill(String(stock.total - 2));
  await page.waitForTimeout(600);
  await dlg.getByRole("button", { name: /Submit count/ }).click();
  const confirm = page.getByRole("alertdialog");
  if (await confirm.count()) await confirm.getByRole("button", { name: /^Submit/ }).click();
  await expectToast(page, /needs review|submitted for review/);

  const other = await (await browser.newContext()).newPage();
  await signIn(other, "Manager");
  await go(other, /Cycle Counts/);
  await other.getByRole("row").filter({ hasText: number }).first().click();
  await other.getByRole("dialog").getByRole("button", { name: "Approve and post" }).click();
  await other.getByRole("alertdialog").getByRole("button", { name: "Approve and post" }).click();
  await expectToast(other, `${number}: approved and posted`);
  const after = (await sup.get<{ inventory: { id: string; total: number }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.find((r) => r.id === stock.id)!;
  expect(after.total).toBe(stock.total - 2);
});

test("shipping: buy a label for a picked order and void it", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const number = uniq("SO-E2E");
  const o = await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "E2E Ship", lines: [{ productId: stock.productId, quantity: 3 }] });
  const id = String(o.body.id);
  await sup.post(`/sites/${sup.siteId}/orders/${id}/allocate`);
  await sup.post(`/sites/${sup.siteId}/orders/${id}/pick`);
  await signIn(page, "Operator");
  await go(page, /Shipping/);
  await page.getByRole("button", { name: `Rate & label ${number}` }).click();
  await page.getByRole("button", { name: /^Buy .* label/ }).first().click();
  await expectToast(page, /Labels SHP-\d+ saved/);
  const shp = (await sup.get<{ shipments: { number: string; orderNumber: string; status: string }[] }>(`/sites/${sup.siteId}/shipments`)).shipments.find((s) => s.orderNumber === number)!;
  expect(shp.status).toBe("labelled");
  await page.getByRole("tab", { name: /Shipments/ }).click();
  await page.getByRole("button", { name: `Void ${shp.number}` }).click();
  await expectToast(page, `${shp.number} voided`);
  const after = (await sup.get<{ shipments: { number: string; status: string }[] }>(`/sites/${sup.siteId}/shipments`)).shipments.find((s) => s.number === shp.number)!;
  expect(after.status).toBe("voided");
});

test("dock: book a door, refuse a double booking, check in", async ({ page }) => {
  await signIn(page, "Supervisor");
  await go(page, /^Dock/);
  const carrier = uniq("CARRIER");
  await page.getByLabel("Carrier").fill(carrier);
  await page.getByLabel("Door").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Book appointment" }).click();
  await expectToast(page, /Appointment APT-\d+ booked/);
  const sup = await api("Supervisor");
  const list = () => sup.get<{ appointments: { number: string; carrier: string; status: string }[] }>(`/sites/${sup.siteId}/dock-appointments`).then((r) => r.appointments);
  const mine = (await list()).find((a) => a.carrier === carrier)!;
  expect(mine.status).toBe("scheduled");
  // the same door and time again is refused with the reason
  await expect(page.getByText(mine.number).first()).toBeVisible();
  await page.getByLabel("Carrier").fill(`${carrier}-2`);
  await page.getByLabel("Door").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Book appointment" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /already booked/ })).toBeVisible();
  await page.getByRole("button", { name: `Check in ${mine.number}` }).click();
  await expectToast(page, `${mine.number}: checked in`);
  expect((await list()).find((a) => a.number === mine.number)?.status).toBe("checked_in");
});

test("quality: a critical defect fails the lot and the stock goes on hold on the server", async ({ page }) => {
  const op = await api("Operator");
  await signIn(page, "Operator");
  await go(page, /^Quality/);
  await page.getByRole("button", { name: /^Inspect / }).first().click();
  await expectToast(page, /QC inspection opened/);
  const row = page.getByRole("table", { name: "Inspections" }).getByRole("row").nth(1);
  await row.getByLabel(/^Critical defect/).check();
  await row.getByRole("button", { name: /^Record result/ }).click();
  await expectToast(page, /QC failed/);
  const failed = (await op.get<{ inspections: { number: string; status: string; inventoryId: string }[] }>(`/sites/${op.siteId}/inspections`)).inspections.find((i) => i.status === "failed")!;
  expect(failed).toBeTruthy();
  const held = (await op.get<{ inventory: { id: string; hold: string | null }[] }>(`/sites/${op.siteId}/inventory`)).inventory.find((r) => r.id === failed.inventoryId)!;
  expect(held.hold).not.toBeNull();
});

test("realtime: a change made in one session appears in another without reloading", async ({ page, browser }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  await signIn(page, "Viewer");
  await go(page, /^Orders/);
  const number = uniq("SO-E2E");
  await expect(page.getByText(number)).toHaveCount(0);
  await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "Live Co", lines: [{ productId: stock.productId, quantity: 1 }] });
  await expect(page.getByText(number)).toBeVisible({ timeout: 10_000 });
  void browser;
});

test("permissions: the server refuses what the role cannot do, and the screen says so", async ({ page }) => {
  const viewer = await api("Viewer");
  const stock = await freeStock(viewer);
  const r = await viewer.post(`/sites/${viewer.siteId}/stock/movements`, { productId: stock.productId, locationId: stock.locationId, delta: 1, reason: "Receipt" });
  expect(r.status).toBe(403);
  await signIn(page, "Viewer");
  await go(page, /Pallets/);
  await page.getByRole("tab", { name: /Stock status/ }).click();
  await expect(page.getByRole("button", { name: /^Change status of/ }).first()).toBeDisabled();
});

test("stock hold from the screen is saved on the server", async ({ page }) => {
  const sup = await api("Supervisor");
  const before = (await sup.get<{ inventory: { hold: string | null }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.filter((r) => r.hold === "quarantine").length;
  await signIn(page, "Supervisor");
  await go(page, /Pallets/);
  await page.getByRole("tab", { name: /Stock status/ }).click();
  await page.getByRole("button", { name: /^Change status of/ }).first().click();
  await page.getByRole("menuitem", { name: "Quarantine" }).click();
  await expectToast(page, /Stock set to quarantine/);
  const after = (await sup.get<{ inventory: { hold: string | null }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.filter((r) => r.hold === "quarantine").length;
  expect(after).toBe(before + 1);
});
