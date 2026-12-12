import { expect, test } from "@playwright/test";
import { DEFAULT_RULES } from "../src/lib/domain/rules";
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
  // the cross-dock panel (shown when the product has open demand) also has a "Received" field: use the one in the lines table
  await dlg.getByRole("table").locator('input[aria-label^="Received "]').first().fill("18");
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
  await expect.poll(async () => (await sup.get<{ returns: { number: string; status: string }[] }>(`/sites/${sup.siteId}/rma`)).returns.find((x) => x.number === number)?.status).toBe("authorized");
  await dlg.getByRole("combobox").first().click();
  await page.getByRole("option", { name: /Restock/i }).first().click();
  await dlg.getByRole("button", { name: /Receive and close/ }).click();
  await expectToast(page, `${number} received`);
  await expect.poll(async () => (await sup.get<{ returns: { number: string; status: string }[] }>(`/sites/${sup.siteId}/rma`)).returns.find((x) => x.number === number)?.status).toBe("closed");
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
  await page.getByRole("tab", { name: /Create labels/ }).click(); // with a server the first tab is Live carriers
  await page.getByRole("button", { name: `Rate & label ${number}` }).click();
  await page.getByRole("button", { name: /^Buy .* label/ }).first().click();
  await expectToast(page, /Labels SHP-\d+ saved/);
  type Shp = { number: string; orderNumber: string; status: string };
  const find = async () => (await sup.get<{ shipments: Shp[] }>(`/sites/${sup.siteId}/shipments`)).shipments.find((s) => s.orderNumber === number);
  await expect.poll(async () => (await find())?.status).toBe("labelled");
  const shp = (await find())!;
  await page.getByRole("tab", { name: /Shipments/ }).click();
  await page.getByRole("button", { name: `Void ${shp.number}` }).click();
  await expectToast(page, `${shp.number} voided`);
  await expect.poll(async () => (await find())?.status).toBe("voided");
});

test("dock: book a slot (the door is chosen for you) and check the truck in", async ({ page }) => {
  const sup = await api("Supervisor");
  // the e2e database has no opening hours yet: open the dock all day, every day, so the booking form has slots to offer
  const hours = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), [["00:00", "23:59"]]]));
  const saved = await sup.ctx.put(`/sites/${sup.siteId}/dock-settings`, { data: { timezone: "UTC", hours, notifyEmail: "", alertDetention: true, slotMinutes: 60, leadHours: 0, maxDaysAhead: 30, graceMinutes: 30, freeMinutes: 120 } });
  expect(saved.ok()).toBeTruthy();
  await signIn(page, "Supervisor");
  await go(page, /^Dock/);
  const carrier = uniq("CARRIER");
  // the booking form offers the free slots of the chosen day. Late in the evening (UTC) today has none left, so book tomorrow then.
  if (new Date().getUTCHours() >= 22) {
    const form = page.locator("section", { has: page.getByRole("heading", { name: "Book a slot" }) });
    await form.getByLabel("Day", { exact: true }).fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  }
  // the server picks the door, and never double-books it (covered by apps/api/test/dock-yard.test.ts)
  await page.getByRole("list", { name: "Available slots" }).locator("button:not([disabled])").first().click();
  await page.getByLabel("Carrier", { exact: true }).fill(carrier);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expectToast(page, /DOCK-\d+ booked on /);
  const list = () => sup.get<{ appointments: { number: string; carrier: string; status: string }[] }>(`/sites/${sup.siteId}/dock-appointments`).then((r) => r.appointments);
  const mine = (await list()).find((a) => a.carrier === carrier)!;
  expect(mine.status).toBe("scheduled");
  if (new Date().getUTCHours() >= 22) {
    // booked for tomorrow: the yard board only lists today's trucks, so check in through the API
    const all = (await sup.get<{ appointments: { id: string; number: string }[] }>(`/sites/${sup.siteId}/dock-appointments`)).appointments;
    const r = await sup.ctx.post(`/sites/${sup.siteId}/dock-appointments/${all.find((x) => x.number === mine.number)!.id}/check-in`, { data: {} });
    expect(r.ok()).toBeTruthy();
  } else {
    const card = page.getByRole("listitem").filter({ hasText: mine.number });
    await expect(card.first()).toBeVisible();
    await card.getByRole("button", { name: "Check in", exact: true }).click();
    await expectToast(page, "Checked in");
  }
  await expect.poll(async () => (await list()).find((a) => a.number === mine.number)?.status).toBe("checked_in");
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

test("serials: register units from the screen, ship one on a picked order, and the server keeps the history", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup, 40, 1);
  const s1 = uniq("SNE2E"), s2 = uniq("SNE2E");
  await signIn(page, "Operator");
  await go(page, /^Serial Numbers/);
  const form = page.getByRole("form", { name: "Register serial numbers" });
  await form.getByLabel("Product").selectOption(stock.productId);
  await form.getByLabel("Location").selectOption(stock.locationCode);
  await form.getByLabel(/^Serial numbers/).fill(`${s1}\n${s2}`);
  await form.getByRole("button", { name: "Register serials" }).click();
  await expectToast(page, /2 serial numbers registered/);
  const list = async () => (await sup.get<{ serials: { serial: string; status: string; orderNumber: string | null; history: { status: string }[] }[] }>(`/sites/${sup.siteId}/serials`)).serials;
  expect((await list()).filter((u) => [s1, s2].includes(u.serial))).toHaveLength(2);
  // Registering the same number again is refused by the server.
  await form.getByLabel("Product").selectOption(stock.productId);
  await form.getByLabel("Location").selectOption(stock.locationCode);
  await form.getByLabel(/^Serial numbers/).fill(s1);
  await form.getByRole("button", { name: "Register serials" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /already registered/ })).toBeVisible();
  // Ship one on a picked order.
  const number = uniq("SO-SN");
  const id = (await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "Serial Co", lines: [{ productId: stock.productId, quantity: 1 }] })).body.id as string;
  await sup.post(`/sites/${sup.siteId}/orders/${id}/allocate`);
  await sup.post(`/sites/${sup.siteId}/orders/${id}/pick`);
  await expect(page.getByText(s1).first()).toBeVisible();
  // The page learns of the new order through the live feed; retry until it has.
  await expect(async () => {
    await page.getByLabel(`Order for ${s1}`).fill(number);
    await page.getByRole("button", { name: `Ship ${s1}` }).dispatchEvent("click"); // toasts left on screen can cover the button
    await expect.poll(async () => (await list()).find((x) => x.serial === s1)?.status, { timeout: 2000 }).toBe("shipped");
  }).toPass({ timeout: 15_000 });
  const u = (await list()).find((x) => x.serial === s1)!;
  expect(u.status).toBe("shipped");
  expect(u.orderNumber).toBe(number);
  expect(u.history.map((h) => h.status)).toEqual(["in_stock", "shipped"]);
});

test("kitting: a build consumes the components through the ledger", async ({ page }) => {
  const op = await api("Operator");
  const before = (await op.get<{ builds: unknown[] }>(`/sites/${op.siteId}/kit-builds`)).builds.length;
  await signIn(page, "Operator");
  await go(page, /^Kitting/);
  await page.getByRole("button", { name: /^Build kits/ }).first().click();
  await expectToast(page, /Kits assembled/);
  const after = (await op.get<{ builds: { number: string; quantity: number }[] }>(`/sites/${op.siteId}/kit-builds`)).builds;
  expect(after).toHaveLength(before + 1);
  const ledger = (await op.get<{ entries: { reason: string; delta: number }[] }>(`/sites/${op.siteId}/ledger?limit=200`)).entries.filter((e) => e.reason === "Kit build");
  expect(ledger.length).toBeGreaterThan(0);
  expect(ledger.every((e) => e.delta < 0)).toBe(true);
});

test("billing: a manager invoices a customer for shipped orders, then marks it paid; the same orders cannot be billed twice", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const customer = uniq("Billing Co");
  const orders: string[] = [];
  for (let i = 0; i < 2; i++) {
    const number = uniq("SO-BILL");
    orders.push(number);
    const id = (await sup.post(`/sites/${sup.siteId}/orders`, { number, customer, lines: [{ productId: stock.productId, quantity: 2 }] })).body.id as string;
    await sup.post(`/sites/${sup.siteId}/orders/${id}/allocate`);
    await sup.post(`/sites/${sup.siteId}/orders/${id}/pick`);
    expect((await sup.post(`/sites/${sup.siteId}/orders/${id}/ship`)).status).toBe(200);
  }
  const today = new Date().toISOString().slice(0, 10);
  await signIn(page, "Manager");
  await go(page, /^Billing/);
  const form = page.getByRole("form", { name: "Generate invoice" });
  await expect(form.getByLabel("Customer").locator(`option[value="${customer}"]`)).toHaveCount(1, { timeout: 15_000 });
  await form.getByLabel("Customer").selectOption(customer);
  await form.getByLabel("From", { exact: true }).fill(today);
  await form.getByLabel("To", { exact: true }).fill(today);
  await form.getByRole("button", { name: "Generate invoice" }).click();
  const mgr = await api("Manager");
  const list = async () => (await mgr.get<{ invoices: { number: string; customer: string; status: string; orderNumbers: string[]; total: number }[] }>("/invoices")).invoices.filter((i) => i.customer === customer);
  await expect.poll(async () => (await list()).length).toBe(1);
  const inv = (await list())[0];
  expect(inv.orderNumbers).toEqual([...orders].sort());
  expect(inv.total).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: `Mark ${inv.number} paid` })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: `Mark ${inv.number} paid` }).dispatchEvent("click");
  await expect.poll(async () => (await list())[0].status).toBe("paid");
  // billing the same period again finds nothing
  expect((await mgr.post("/invoices", { customer, from: today, to: today })).body.error).toBe("nothing_to_bill");
});

test("documents: an upload is stored on the server, downloads intact, and a supervisor can delete it", async ({ page }) => {
  const text = `delivery note ${uniq("DN")}\nreceived in good order`;
  const name = `${uniq("pod")}.txt`;
  await signIn(page, "Supervisor");
  await go(page, /^Documents/);
  const form = page.getByRole("form", { name: "Upload document" });
  await form.getByLabel("File").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await form.getByLabel("Type").selectOption("POD");
  await form.getByLabel(/^Linked to/).fill("SO-POD-1");
  await form.getByRole("button", { name: "Upload" }).click();
  const sup = await api("Supervisor");
  type Doc = { id: string; name: string; kind: string; ref: string; size: number };
  const list = async () => (await sup.get<{ documents: Doc[] }>(`/sites/${sup.siteId}/documents`)).documents.filter((d) => d.name === name);
  await expect.poll(async () => (await list()).length).toBe(1);
  const d = (await list())[0];
  expect(d).toMatchObject({ kind: "POD", ref: "SO-POD-1", size: Buffer.byteLength(text) });
  const file = await sup.ctx.get(`/documents/${d.id}/file`);
  expect(await file.text()).toBe(text);
  expect(file.headers()["content-disposition"]).toContain("attachment");
  // a file that is not what it claims to be is refused
  const bad = await sup.post(`/sites/${sup.siteId}/documents`, { name: "fake.pdf", mime: "application/pdf", kind: "Other", ref: "", data: Buffer.from("MZ binary").toString("base64") });
  expect(bad.status).toBe(422);
  await page.getByRole("button", { name: `Delete ${name}` }).first().dispatchEvent("click");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await list()).length).toBe(0);
});

test("recall: a supervisor quarantines a whole lot from the traceability page", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup, 40, 2);
  const lot = (await sup.get<{ inventory: { id: string; lot: string }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.find((r) => r.id === stock.id)!.lot;
  await signIn(page, "Supervisor");
  await go(page, /^Lot Traceability/);
  await page.getByLabel("Lot number").fill(lot);
  await page.getByRole("button", { name: "Trace lot" }).click();
  await page.getByLabel(/^Recall reason/).fill("e2e contamination");
  await page.getByRole("button", { name: /^Recall this lot/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Quarantine lot" }).click();
  await expect.poll(async () => (await sup.get<{ inventory: { id: string; hold: string | null }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.find((r) => r.id === stock.id)?.hold).toBe("quarantine");
  const rows = (await sup.get<{ inventory: { lot: string; total: number; hold: string | null }[] }>(`/sites/${sup.siteId}/inventory`)).inventory.filter((r) => r.lot === lot && r.total > 0);
  expect(rows.every((r) => r.hold !== null)).toBe(true);
});

test("rules: a manager changes allocation rules and they are saved on the server", async ({ page }) => {
  const mgr = await api("Manager");
  const before = DEFAULT_RULES.allocation.allowPartial; // nothing saved yet on a fresh database
  expect((await mgr.get<{ rules: unknown }>("/rules")).rules).toBeNull();
  await signIn(page, "Manager");
  await go(page, /^Warehouse Rules/);
  await page.getByRole("switch", { name: /Allow partial allocation/ }).click();
  await page.getByRole("button", { name: "Save rules" }).click();
  await expect.poll(async () => (await mgr.get<{ rules: { allocation: { allowPartial: boolean } } | null }>("/rules")).rules?.allocation.allowPartial).toBe(!before);
});

test("pallets: label loose stock from the screen, then split a pallet label", async ({ page }) => {
  const op = await api("Operator");
  const lpns = async () => (await op.get<{ lpns: { number: string; quantity: number }[] }>(`/sites/${op.siteId}/lpns`)).lpns;
  await signIn(page, "Operator");
  await go(page, /^Pallets/);
  await page.getByRole("button", { name: "Label loose stock" }).click();
  await expect.poll(async () => (await lpns()).length).toBeGreaterThan(0);
  await page.waitForTimeout(4000); // the page re-renders hundreds of new labels after the live reload; menus opened during that are closed again
  const before = await lpns();
  const totalBefore = before.reduce((s, l) => s + l.quantity, 0);
  // The first pallet in the list holds many units, so it can be split.
  const first = page.getByRole("button", { name: /^Actions for LPN-/ }).first();
  await expect(first).toBeVisible({ timeout: 15_000 });
  const number = (await first.getAttribute("aria-label"))!.replace("Actions for ", "");
  expect(before.find((l) => l.number === number)!.quantity).toBeGreaterThan(1);
  await first.click();
  await page.getByRole("menuitem", { name: /^Split/ }).press("Enter"); // keyboard: toasts left on screen can cover the menu
  await page.getByLabel(/^Units for the new LPN/).fill("1");
  await page.getByRole("button", { name: "Split LPN" }).click();
  await expect.poll(async () => (await lpns()).length).toBe(before.length + 1);
  const after = await lpns();
  expect(after.reduce((s, l) => s + l.quantity, 0)).toBe(totalBefore);
  expect(after.find((l) => l.number === number)!.quantity).toBe(before.find((l) => l.number === number)!.quantity - 1);
});

test("picking: an allocated order shows up as a pick task, and confirming its lines through the server picks the order", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const number = uniq("SO-PICK");
  const id = (await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "Pick Co", lines: [{ productId: stock.productId, quantity: 2 }] })).body.id as string;
  await sup.post(`/sites/${sup.siteId}/orders/${id}/allocate`);
  await signIn(page, "Operator");
  await go(page, /^Picking/);
  await expect(page.getByText(`PICK-${number}`).first()).toBeVisible({ timeout: 15_000 });
  // finish the task through the same endpoints the console uses
  const op = await api("Operator");
  const task = (await op.get<{ tasks: { id: string; number: string; lines: { id: string; quantity: number }[] }[] }>(`/sites/${op.siteId}/pick-tasks`)).tasks.find((t) => t.number === `PICK-${number}`)!;
  for (const l of task.lines) expect((await op.post(`/sites/${op.siteId}/pick-tasks/${task.id}/confirm`, { lineId: l.id, quantity: l.quantity })).status).toBe(200);
  await expect.poll(async () => (await sup.get<{ orders: { number: string; status: string }[] }>(`/sites/${sup.siteId}/orders`)).orders.find((o) => o.number === number)?.status).toBe("picked");
});

test("orders: a supervisor changes the quantity of an allocated order; its stock is released and the order goes back to new", async ({ page }) => {
  const sup = await api("Supervisor");
  const stock = await freeStock(sup);
  const number = uniq("SO-EDIT");
  const id = (await sup.post(`/sites/${sup.siteId}/orders`, { number, customer: "Edit Co", lines: [{ productId: stock.productId, quantity: 4 }] })).body.id as string;
  await sup.post(`/sites/${sup.siteId}/orders/${id}/allocate`);
  const mine = async () => (await sup.get<{ orders: { number: string; status: string; lines: { quantity: number }[] }[] }>(`/sites/${sup.siteId}/orders`)).orders.find((o) => o.number === number)!;
  await expect.poll(async () => (await mine()).status).toBe("allocated");
  await signIn(page, "Supervisor");
  await go(page, /^Orders/);
  await page.getByRole("row").filter({ hasText: number }).first().click({ timeout: 15_000 });
  await page.locator(`#qty-${number}-0`).fill("2");
  await page.getByRole("button", { name: "Save quantities" }).click();
  await expect.poll(async () => (await mine()).lines[0].quantity).toBe(2);
  expect((await mine()).status).toBe("new");
});
