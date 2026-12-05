import { describe, expect, it } from "vitest";
import { login, useApp, PASSWORD } from "./helpers.js";
import { hashPassword } from "../src/auth/password.js";
import { postMovement } from "../src/services/ledger.js";
import { takeSnapshot } from "../src/services/reporting.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const ck = async (r: "Operator" | "Supervisor" | "Manager" | "Admin") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, cookie: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });

async function receive(productId: string, locationId: string, qty: number, expires?: string, lot = "L1") {
  const w = ctx.world;
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId, locationId, lot, delta: qty, reason: "Receipt", ...(expires ? { expiresAt: new Date(expires) } : {}) }));
}
const ownedProduct = async (sku: string, owner: string, price = 10) =>
  (await ctx.db.query("INSERT INTO products(tenant_id, sku, name, owner, unit_price, unit_cost) VALUES ($1,$2,$2,$3,$4,1) RETURNING id", [ctx.world.tenantId, sku, owner, price])).rows[0].id as string;

describe("stock ownership", () => {
  it("an order for one client cannot use another client's product, but shared stock is fine", async () => {
    const w = ctx.world;
    const mine = await ownedProduct("ACME-1", "Acme");
    const theirs = await ownedProduct("BETA-1", "Beta");
    const shared = w.productId; // owner ''
    const sup = await ck("Supervisor");
    const make = (customer: string, productId: string, number: string) => call("POST", `/sites/${w.siteId}/orders`, sup, { number, customer, lines: [{ productId, quantity: 1 }] });
    expect((await make("Acme", mine, "SO-1")).statusCode).toBe(201);
    const wrong = await make("Acme", theirs, "SO-2");
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().error).toBe("owned_by_other_client");
    expect(wrong.json().message).toMatch(/BETA-1 belongs to Beta/);
    expect((await make("Acme", shared, "SO-3")).statusCode).toBe(201);
    expect((await ctx.db.query("SELECT 1 FROM orders WHERE number = 'SO-2'")).rowCount).toBe(0); // nothing half-made
  });

  it("an Admin or catalog editor sets the owner on a product, and it is listed", async () => {
    const w = ctx.world;
    const r = await call("PUT", `/products/${w.productId}`, await ck("Supervisor"), { name: "Widget", owner: "Acme" });
    expect(r.statusCode).toBe(200);
    const list = (await call("GET", "/products", await ck("Operator"))).json().products as { id: string; owner: string }[];
    expect(list.find((p) => p.id === w.productId)?.owner).toBe("Acme");
    await call("PUT", `/products/${w.productId}`, await ck("Supervisor"), { name: "Widget renamed" }); // leaving owner out keeps it
    expect(((await call("GET", "/products", await ck("Operator"))).json().products as { id: string; owner: string }[]).find((p) => p.id === w.productId)?.owner).toBe("Acme");
  });
});

describe("assigning products to a client", () => {
  it("replaces the client's list, refuses another client's SKU, and reports unknown ones", async () => {
    const w = ctx.world;
    await ownedProduct("A-1", ""); await ownedProduct("A-2", ""); await ownedProduct("B-1", "Beta");
    const sup = await ck("Supervisor");
    const put = (customer: string, skus: string[]) => call("PUT", `/clients/${customer}/products`, sup, { skus });
    expect((await put("Acme", ["a-1", "A-2"])).json()).toMatchObject({ assigned: 2, released: 0, total: 2 });
    expect((await put("Acme", ["A-1"])).json()).toMatchObject({ assigned: 0, released: 1 }); // A-2 goes back to the company
    expect((await ctx.db.query("SELECT owner FROM products WHERE sku = 'A-2'")).rows[0].owner).toBe("");
    const taken = await put("Acme", ["A-1", "B-1"]);
    expect(taken.statusCode).toBe(409);
    expect(taken.json().message).toMatch(/B-1 already belongs to Beta/);
    expect((await ctx.db.query("SELECT owner FROM products WHERE sku = 'A-1'")).rows[0].owner).toBe("Acme"); // refusal changed nothing
    expect((await put("Acme", ["NOPE-9"])).statusCode).toBe(422);
    expect((await call("PUT", "/clients/Acme/products", await ck("Operator"), { skus: [] })).statusCode).toBe(403);
    expect((await call("GET", "/clients/Acme", await ck("Manager"))).json()).toMatchObject({ customer: "Acme", skus: ["A-1"], terms: null });
    void w;
  });
});

describe("client terms", () => {
  it("a client's own rates replace the company card, and anything left empty falls back to it", async () => {
    const w = ctx.world;
    const mgr = await ck("Manager");
    await call("PUT", "/billing/rate-card", mgr, { perPickLine: 1, perUnit: 0.5, perCarton: 2, freightMarkupPct: 0, taxPct: 0, minimumCharge: 0 });
    const p = await ownedProduct("ACME-1", "Acme");
    await receive(p, w.locationId, 50);
    const sup = await ck("Supervisor");
    const ship = async (customer: string, number: string) => {
      const id = (await call("POST", `/sites/${w.siteId}/orders`, sup, { number, customer, lines: [{ productId: customer === "Acme" ? p : w.productId, quantity: 4 }] })).json().id;
      await receive(w.productId, w.locationId, 10, undefined, "SH");
      for (const a of ["allocate", "pick", "ship"]) expect((await call("POST", `/sites/${w.siteId}/orders/${id}/${a}`, a === "allocate" ? sup : await ck("Operator"))).statusCode).toBeLessThan(300);
    };
    await ship("Acme", "SO-A");
    await ship("Beta", "SO-B");
    expect((await call("PUT", "/clients/Acme/terms", mgr, { perPickLine: null, perUnit: 0.1, perCarton: null, freightMarkupPct: null, taxPct: null, minimumCharge: null, storagePerPalletDay: null, storagePerUnitDay: null, minShelfLifeDays: 0 })).statusCode).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    const inv = async (customer: string) => (await call("POST", "/invoices", mgr, { customer, from: today, to: today })).json();
    const a = await inv("Acme"), b = await inv("Beta");
    const rows = (await call("GET", "/invoices", mgr)).json().invoices as { number: string; lines: { description: string; rate: number }[] }[];
    const rate = (num: string, d: string) => rows.find((r) => r.number === num)!.lines.find((l) => l.description.startsWith(d))!.rate;
    expect(rate(a.number, "Units handled")).toBe(0.1); // Acme's own rate
    expect(rate(a.number, "Order lines")).toBe(1); // company rate, nothing agreed
    expect(rate(b.number, "Units handled")).toBe(0.5); // Beta has no terms
    const list = (await call("GET", "/clients", mgr)).json().clients as { customer: string; products: number; terms: unknown }[];
    expect(list.find((c) => c.customer === "Acme")).toMatchObject({ products: 1 });
    expect((await call("DELETE", "/clients/Acme/terms", mgr)).statusCode).toBe(200);
    expect((await call("PUT", "/clients/Acme/terms", await ck("Supervisor"), { perPickLine: null, perUnit: null, perCarton: null, freightMarkupPct: null, taxPct: null, minimumCharge: null, storagePerPalletDay: null, storagePerUnitDay: null, minShelfLifeDays: 0 })).statusCode).toBe(403);
  });

  it("a client's minimum shelf life keeps short-dated lots out of its orders", async () => {
    const w = ctx.world;
    const mgr = await ck("Manager"), sup = await ck("Supervisor"), op = await ck("Operator");
    const p = await ownedProduct("ACME-1", "Acme");
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), later = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
    await receive(p, w.locationId, 5, soon, "SOON");
    await call("PUT", "/clients/Acme/terms", mgr, { perPickLine: null, perUnit: null, perCarton: null, freightMarkupPct: null, taxPct: null, minimumCharge: null, storagePerPalletDay: null, storagePerUnitDay: null, minShelfLifeDays: 30 });
    const o1 = (await call("POST", `/sites/${w.siteId}/orders`, sup, { number: "SO-1", customer: "Acme", lines: [{ productId: p, quantity: 3 }] })).json().id;
    const short = await call("POST", `/sites/${w.siteId}/orders/${o1}/allocate`, op);
    expect(short.statusCode).toBe(403); // an Operator may not release orders; the Supervisor does
    const refused = await call("POST", `/sites/${w.siteId}/orders/${o1}/allocate`, sup);
    expect(refused.statusCode).toBe(409); // only the 10-day lot exists, and Acme wants 30
    await receive(p, w.locationId, 5, later, "LATER");
    expect((await call("POST", `/sites/${w.siteId}/orders/${o1}/allocate`, sup)).statusCode).toBe(200);
    const taken = (await ctx.db.query("SELECT i.lot FROM reservations r JOIN inventory i ON i.id = r.inventory_id")).rows.map((r) => r.lot);
    expect(taken).toEqual(["LATER"]);
  });
});

describe("storage billing", () => {
  async function setupStorage() {
    const w = ctx.world;
    const mgr = await ck("Manager");
    await call("PUT", "/billing/rate-card", mgr, { perPickLine: 0, perUnit: 0, perCarton: 0, freightMarkupPct: 0, taxPct: 0, minimumCharge: 0, storagePerPalletDay: 2, storagePerUnitDay: 0.1 });
    const p = await ownedProduct("ACME-1", "Acme");
    await ctx.db.query("ALTER TABLE ledger DISABLE TRIGGER ledger_append_only");
    const inv = (await ctx.db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total) VALUES ($1,$2,$3,$4,'L',10) RETURNING id", [w.tenantId, w.siteId, p, w.location2Id])).rows[0].id;
    await ctx.db.query(`INSERT INTO ledger(tenant_id, site_id, inventory_id, product_id, location_id, lot, delta, balance, reason, created_at) VALUES ($1,$2,$3,$4,$5,'L',10,10,'Receipt','2025-06-01T08:00:00Z')`, [w.tenantId, w.siteId, inv, p, w.location2Id]);
    await ctx.db.query("ALTER TABLE ledger ENABLE TRIGGER ledger_append_only");
    for (const d of ["2025-06-01", "2025-06-02", "2025-06-03"]) await takeSnapshot(ctx.db, w.tenantId, w.siteId, d);
    return { mgr };
  }

  it("bills pallet-days and unit-days from the daily snapshots, once, and again after a void", async () => {
    const { mgr } = await setupStorage();
    const bill = () => call("POST", "/invoices", mgr, { customer: "Acme", from: "2025-06-01", to: "2025-06-03" });
    const first = await bill();
    expect(first.statusCode).toBe(201);
    const inv = ((await call("GET", "/invoices", mgr)).json().invoices as { number: string; lines: { description: string; quantity: number; amount: number }[]; subtotal: number }[])[0];
    const pallet = inv.lines.find((l) => l.description.startsWith("Pallet positions"))!;
    const units = inv.lines.find((l) => l.description.startsWith("Units stored"))!;
    expect(pallet).toMatchObject({ quantity: 3, amount: 6 }); // one pallet position for 3 days at 2
    expect(units).toMatchObject({ quantity: 30, amount: 3 }); // 10 units for 3 days at 0.1
    expect(inv.subtotal).toBe(9);
    expect(pallet.description).toMatch(/3 days recorded/);
    // The same days are not billed twice.
    const again = await bill();
    expect(again.statusCode).toBe(422);
    expect(again.json().error).toBe("nothing_to_bill");
    // A wider period only bills the days that are not yet on an invoice (none exist beyond the 3).
    expect((await call("POST", "/invoices", mgr, { customer: "Acme", from: "2025-06-01", to: "2025-06-10" })).statusCode).toBe(422);
    // Voiding frees the days.
    expect((await call("POST", `/invoices/${first.json().id}/status`, mgr, { status: "void" })).statusCode).toBe(200);
    expect((await bill()).statusCode).toBe(201);
  });

  it("a client with its own storage rate pays that, and one with none pays nothing for storage", async () => {
    const { mgr } = await setupStorage();
    await call("PUT", "/clients/Acme/terms", mgr, { perPickLine: null, perUnit: null, perCarton: null, freightMarkupPct: null, taxPct: null, minimumCharge: null, storagePerPalletDay: 5, storagePerUnitDay: 0, minShelfLifeDays: 0 });
    expect((await call("POST", "/invoices", mgr, { customer: "Acme", from: "2025-06-01", to: "2025-06-03" })).statusCode).toBe(201);
    const inv = ((await call("GET", "/invoices", mgr)).json().invoices as { lines: { description: string; amount: number }[]; subtotal: number }[])[0];
    expect(inv.lines.find((l) => l.description.startsWith("Pallet positions"))!.amount).toBe(15);
    expect(inv.lines.some((l) => l.description.startsWith("Units stored"))).toBe(false);
    expect((await call("POST", "/invoices", mgr, { customer: "Nobody", from: "2025-06-01", to: "2025-06-03" })).statusCode).toBe(422);
  });
});

describe("customer portal", () => {
  async function portalUser(customer: string, email: string) {
    const w = ctx.world;
    const id = (await ctx.db.query("INSERT INTO users(tenant_id, email, name, role, password_hash, portal_customer) VALUES ($1,$2,$3,'Viewer',$4,$5) RETURNING id", [w.tenantId, email, `Portal ${customer}`, await hashPassword(PASSWORD), customer])).rows[0].id;
    await ctx.db.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [id, w.siteId]);
    return (await login(ctx.app, email)).cookie;
  }

  it("shows a client only its own stock, orders and invoices", async () => {
    const w = ctx.world;
    const acme = await ownedProduct("ACME-1", "Acme"), beta = await ownedProduct("BETA-1", "Beta");
    await receive(acme, w.locationId, 12, "2030-01-01", "LOT-A");
    await receive(beta, w.locationId, 99);
    const sup = await ck("Supervisor");
    await call("POST", `/sites/${w.siteId}/orders`, sup, { number: "SO-ACME", customer: "Acme", lines: [{ productId: acme, quantity: 2 }] });
    await call("POST", `/sites/${w.siteId}/orders`, sup, { number: "SO-BETA", customer: "Beta", lines: [{ productId: beta, quantity: 2 }] });
    await ctx.db.query("INSERT INTO invoices(tenant_id, number, customer, period_from, period_to, lines, subtotal, tax, total) VALUES ($1,'INV-1','Acme','2025-06-01','2025-06-30','[]',5,0,5), ($1,'INV-2','Beta','2025-06-01','2025-06-30','[]',7,0,7)", [w.tenantId]);
    const portal = await portalUser("Acme", "portal@acme.test");
    const stock = (await call("GET", "/portal/stock", portal)).json().stock as { sku: string; onHand: number; lots: { lot: string }[] }[];
    expect(stock.map((s) => s.sku)).toEqual(["ACME-1"]);
    expect(stock[0]).toMatchObject({ onHand: 12, available: 12 });
    expect(stock[0].lots[0].lot).toBe("LOT-A");
    expect(((await call("GET", "/portal/orders", portal)).json().orders as { number: string }[]).map((o) => o.number)).toEqual(["SO-ACME"]);
    expect(((await call("GET", "/portal/invoices", portal)).json().invoices as { number: string }[]).map((i) => i.number)).toEqual(["INV-1"]);
    expect((await call("GET", "/portal/me", portal)).json()).toMatchObject({ customer: "Acme" });
  });

  it("can place an order for its own products only, and it lands as a new order for the warehouse", async () => {
    const w = ctx.world;
    const acme = await ownedProduct("ACME-1", "Acme"), beta = await ownedProduct("BETA-1", "Beta");
    const portal = await portalUser("Acme", "portal@acme.test");
    const bad = await call("POST", "/portal/orders", portal, { lines: [{ productId: beta, quantity: 1 }] });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toBe("not_your_product");
    expect((await call("POST", "/portal/orders", portal, { lines: [{ productId: w.productId, quantity: 1 }] })).statusCode).toBe(422); // company stock is not theirs
    const ok = await call("POST", "/portal/orders", portal, { reference: "PO 17", lines: [{ productId: acme, quantity: 3 }] });
    expect(ok.statusCode).toBe(201);
    const row = (await ctx.db.query("SELECT customer, status FROM orders WHERE number = $1", [ok.json().number])).rows[0];
    expect(row).toEqual({ customer: "Acme", status: "new" });
    expect((await call("GET", `/sites/${w.siteId}/orders`, await ck("Supervisor"))).json().orders.map((o: { number: string }) => o.number)).toContain(ok.json().number);
  });

  it("is refused everywhere else: the warehouse API, the assistant, other clients' data", async () => {
    const w = ctx.world;
    const portal = await portalUser("Acme", "portal@acme.test");
    for (const [m, url] of [["GET", `/sites/${w.siteId}/inventory`], ["GET", `/sites/${w.siteId}/orders`], ["GET", "/products"], ["GET", "/invoices"], ["GET", "/users"], ["GET", "/clients"], ["GET", "/workflows"], ["GET", `/sites/${w.siteId}/reports/valuation`], ["POST", "/ai/chat"]] as const) {
      const r = await call(m, url, portal, m === "POST" ? {} : undefined);
      expect(r.statusCode, url).toBe(403);
      expect(r.json().error, url).toBe("portal_only");
    }
    expect((await call("GET", "/auth/me", portal)).json().portalCustomer).toBe("Acme");
    // A warehouse user is not a portal user.
    expect((await call("GET", "/portal/stock", await ck("Manager"))).statusCode).toBe(403);
  });

  it("an Admin creates a portal login, which needs the Viewer role", async () => {
    const w = ctx.world;
    const admin = await ck("Admin");
    const bad = await call("POST", "/users", admin, { email: "p@acme.test", name: "Acme Portal", role: "Manager", siteIds: [w.siteId], portalCustomer: "Acme" });
    expect(bad.statusCode).toBe(422);
    const ok = await call("POST", "/users", admin, { email: "p@acme.test", name: "Acme Portal", role: "Viewer", siteIds: [w.siteId], portalCustomer: "Acme" });
    expect(ok.statusCode).toBe(201);
    expect((await ctx.db.query("SELECT portal_customer FROM users WHERE email = 'p@acme.test'")).rows[0].portal_customer).toBe("Acme");
    const listed = (await call("GET", "/users", admin)).json().users as { email: string; portalCustomer: string | null }[];
    expect(listed.find((u) => u.email === "p@acme.test")?.portalCustomer).toBe("Acme");
    // Promoting a portal login to a warehouse role is refused unless the portal link is removed in the same change.
    const id = ok.json().id;
    expect((await call("PATCH", `/users/${id}`, admin, { role: "Manager" })).statusCode).toBe(422);
    expect((await call("PATCH", `/users/${id}`, admin, { role: "Manager", portalCustomer: null })).statusCode).toBe(200);
  });
});
