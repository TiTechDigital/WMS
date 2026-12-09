import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import { buildApp } from "../src/app.js";
import { createPool, withTx, type Db } from "../src/db.js";
import { createSecretBox } from "../src/auth/secret-box.js";
import { postMovement } from "../src/services/ledger.js";
import { createChannelService } from "../src/channels/service.js";
import { createCarrierService } from "../src/carriers/service.js";
import { login, resetDb, runtimeDb, seedWorld, type World } from "./helpers.js";
import type { Fetch } from "../src/carriers/types.js";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
const calls: Call[] = [];
let script: (c: Call) => { status: number; body?: unknown } | undefined = () => undefined;
const fake: Fetch = async (url, init) => {
  const c: Call = { url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body && /^[{[]/.test(init.body) ? JSON.parse(init.body) : init?.body };
  calls.push(c);
  const r = script(c) ?? { status: 404, body: { error: "unscripted " + url } };
  return { status: r.status, text: async () => (r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body)) };
};

let owner: Db, app: FastifyInstance, w: World;
const box = createSecretBox(randomBytes(32).toString("hex"));
beforeAll(async () => { owner = createPool(); app = buildApp(runtimeDb(), { carriers: { secretBox: box, fetch: fake } }); await app.ready(); });
afterAll(async () => { await app.close(); await owner.end(); });
beforeEach(async () => { await resetDb(owner); w = await seedWorld(owner); calls.length = 0; script = () => undefined; });

const as = async (r: "Operator" | "Admin" | "Viewer") => (await login(app, w.users[r].email)).cookie;
const req = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
const svc = () => createChannelService(createCarrierService({ secretBox: box, fetch: fake }));
const connect = async (kind: string, credentials: Record<string, string>, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  req("POST", "/channels/accounts", await as("Admin"), { kind, name: `${kind} shop`, siteId: w.siteId, config, credentials, backfillDays: 1, ...extra });
const sync = async (id: string) => (await req("POST", `/channels/accounts/${id}/sync`, await as("Admin"))).json();
const orders = async () => (await owner.query("SELECT o.number, o.customer, o.ship_to, (SELECT json_agg(json_build_object('sku', p.sku, 'q', l.quantity)) FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = o.id) AS lines FROM orders o ORDER BY o.number")).rows;
const stock = async (qty = 50) => withTx(owner, (tx) => postMovement(tx, { tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: qty, reason: "Receipt" }));

const shopifyOrder = (n: string, sku = "WIDGET-1", qty = 2) => ({ id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: "2026-12-09T10:00:00Z", updatedAt: "2026-12-09T10:05:00Z", email: "b@x.it",
  shippingAddress: { name: "Mario Rossi", address1: "Via Verdi 5", city: "Torino", provinceCode: "TO", zip: "10100", countryCodeV2: "IT", phone: "+39011" }, lineItems: { nodes: [{ sku, currentQuantity: qty, title: "Widget" }] } });

describe("Shopify", () => {
  const shop = async () => (await connect("shopify", { accessToken: "shpat_x" }, { shop: "demo-store.myshopify.com" }, { syncStock: true })).json().id as string;
  it("brings an order in once, keeps one with an unknown SKU waiting until the product exists, and sends stock back", async () => {
    let batch = [shopifyOrder("1001"), shopifyOrder("1002", "NEW-SKU", 1)];
    const pushed: unknown[] = [];
    script = (c) => {
      const q = String((c.body as { query?: string })?.query ?? "");
      if (q.includes("shop {")) return { status: 200, body: { data: { shop: { name: "Demo" } } } };
      if (q.includes("orders(")) return { status: 200, body: { data: { orders: { pageInfo: { hasNextPage: false }, nodes: batch } } } };
      if (q.includes("locations(")) return { status: 200, body: { data: { locations: { nodes: [{ id: "gid://shopify/Location/9" }] } } } };
      if (q.includes("inventoryItems(")) return { status: 200, body: { data: { inventoryItems: { nodes: [{ id: "gid://shopify/InventoryItem/1", sku: "WIDGET-1", inventoryLevels: { nodes: [{ location: { id: "gid://shopify/Location/9" } }] } }] } } } };
      if (q.includes("inventorySetQuantities")) { pushed.push((c.body as { variables: unknown }).variables); return { status: 200, body: { data: { inventorySetQuantities: { userErrors: [] } } } }; }
      return undefined;
    };
    const id = await shop();
    expect((await req("POST", `/channels/accounts/${id}/test`, await as("Admin"))).json()).toMatchObject({ ok: true });
    await stock(30);
    const r1 = await sync(id);
    expect(r1).toMatchObject({ imported: 1, waiting: 1, stockSent: 1 });
    expect(calls[0].headers["X-Shopify-Access-Token"]).toBe("shpat_x");
    expect(calls[0].url).toBe("https://demo-store.myshopify.com/admin/api/2026-10/graphql.json");
    const o = await orders();
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ number: "SHOP-1001", lines: [{ sku: "WIDGET-1", q: 2 }], ship_to: { name: "Mario Rossi", city: "Torino", country: "IT" } });
    expect(JSON.stringify(pushed[0])).toContain('"quantity":30');
    // the same orders again: nothing new, nothing doubled, no stock resent
    expect(await sync(id)).toMatchObject({ imported: 0, waiting: 1, stockSent: 0 });
    expect(await orders()).toHaveLength(1);
    const issues = (await req("GET", "/channels/issues", await as("Admin"))).json().issues;
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("NEW-SKU");
    // add the product, and the waiting order comes in at the next sync even though the shop no longer lists it
    batch = [];
    await owner.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1,'NEW-SKU','New')", [w.tenantId]);
    expect(await sync(id)).toMatchObject({ imported: 1, waiting: 0 });
    expect((await orders()).map((x) => x.number)).toEqual(["SHOP-1001", "SHOP-1002"]);
    expect((await req("GET", "/channels/issues", await as("Admin"))).json().issues).toHaveLength(0);
  });
  it("keeps secrets out of what the browser gets, and only an Admin can connect", async () => {
    const id = await shop();
    const list = (await req("GET", "/channels/accounts", await as("Operator"))).json().accounts;
    expect(list[0]).toMatchObject({ id, kind: "shopify", secretKeys: ["accessToken"], imported: 0 });
    expect(JSON.stringify(list)).not.toContain("shpat_x");
    expect((await req("POST", "/channels/accounts", await as("Operator"), { kind: "shopify", name: "x", siteId: w.siteId, config: { shop: "a.myshopify.com" }, credentials: { accessToken: "t" } })).statusCode).toBe(403);
    expect((await connect("shopify", { accessToken: "t" }, { shop: "evil.example.com" })).statusCode).toBe(422);
  });
  it("does not push stock until the owner switches it on, and records a failed connection", async () => {
    script = (c) => (String((c.body as { query?: string })?.query).includes("orders(") ? { status: 401, body: {} } : undefined);
    const id = (await connect("shopify", { accessToken: "bad" }, { shop: "demo-store.myshopify.com" })).json().id;
    await stock(5);
    const r = await sync(id);
    expect(r.error).toContain("refused the login");
    expect((await req("GET", "/channels/accounts", await as("Admin"))).json().accounts[0].lastError).toContain("refused the login");
    expect(calls.some((c) => String((c.body as { query?: string })?.query).includes("inventorySetQuantities"))).toBe(false);
  });
});

describe("Shopify with a Dev Dashboard app", () => {
  it("exchanges the client id and secret for a token once, then uses it", async () => {
    script = (c) => {
      if (c.url === "https://demo-store.myshopify.com/admin/oauth/access_token") return { status: 200, body: { access_token: "shpat_24h", expires_in: 86399 } };
      const q = String((c.body as { query?: string })?.query ?? "");
      if (q.includes("orders(")) return { status: 200, body: { data: { orders: { pageInfo: { hasNextPage: false }, nodes: [shopifyOrder("3001")] } } } };
      return undefined;
    };
    const id = (await connect("shopify", { clientId: "cid", clientSecret: "csec" }, { shop: "demo-store.myshopify.com" })).json().id;
    expect(await sync(id)).toMatchObject({ imported: 1 });
    expect(calls[0].body).toEqual({ grant_type: "client_credentials", client_id: "cid", client_secret: "csec" });
    expect(calls.filter((c) => c.url.endsWith("/graphql.json")).every((c) => c.headers["X-Shopify-Access-Token"] === "shpat_24h")).toBe(true);
    expect((await connect("shopify", {}, { shop: "demo-store.myshopify.com" }, { name: "none" })).statusCode).toBe(422);
  });
});

describe("WooCommerce", () => {
  it("imports processing orders, refuses a private store address, and updates stock by SKU", async () => {
    script = (c) => {
      if (c.url.includes("/wc/v3/orders")) return { status: 200, body: [{ id: 501, number: "501", date_created_gmt: "2026-12-09T09:00:00", date_modified_gmt: "2026-12-09T09:30:00",
        shipping: { first_name: "Anna", last_name: "Bianchi", address_1: "Corso 1", city: "Roma", postcode: "00100", state: "RM", country: "IT", phone: "" }, billing: { email: "a@x.it", phone: "+39060" },
        line_items: [{ sku: "WIDGET-1", quantity: 3, name: "Widget" }] }] };
      if (c.url.includes("/products?sku=WIDGET-1")) return { status: 200, body: [{ id: 77, type: "simple", parent_id: 0 }] };
      if (c.method === "PUT" && c.url.endsWith("/products/77")) return { status: 200, body: {} };
      return undefined;
    };
    expect((await connect("woocommerce", { consumerKey: "ck", consumerSecret: "cs" }, { storeUrl: "https://127.0.0.1" })).statusCode).toBe(201);
    const bad = (await req("GET", "/channels/accounts", await as("Admin"))).json().accounts[0];
    expect((await req("POST", `/channels/accounts/${bad.id}/test`, await as("Admin"))).json()).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
    await req("DELETE", `/channels/accounts/${bad.id}`, await as("Admin"));
    const id = (await connect("woocommerce", { consumerKey: "ck", consumerSecret: "cs" }, { storeUrl: "https://93.184.216.34/shop" }, { syncStock: true })).json().id;
    await stock(12);
    expect(await sync(id)).toMatchObject({ imported: 1, stockSent: 1 });
    expect((await orders())[0]).toMatchObject({ number: "WOO-501", lines: [{ sku: "WIDGET-1", q: 3 }], ship_to: { name: "Anna Bianchi", city: "Roma" } });
    expect(calls[0].url).toContain("https://93.184.216.34/shop/wp-json/wc/v3/orders?status=processing");
    expect(calls[0].headers.Authorization).toBe("Basic " + Buffer.from("ck:cs").toString("base64"));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ manage_stock: true, stock_quantity: 12 });
  });
});

describe("Amazon", () => {
  it("signs in, imports unshipped orders with their address, and updates the listing quantity", async () => {
    script = (c) => {
      if (c.url === "https://api.amazon.com/auth/o2/token") return { status: 200, body: { access_token: "atza" } };
      if (c.url.includes("/orders/v0/orders?MarketplaceIds=")) return { status: 200, body: { payload: { Orders: [{ AmazonOrderId: "171-1", PurchaseDate: "2026-12-09T08:00:00Z", LastUpdateDate: "2026-12-09T08:10:00Z" }] } } };
      if (c.url.endsWith("/171-1/orderItems")) return { status: 200, body: { payload: { OrderItems: [{ SellerSKU: "WIDGET-1", QuantityOrdered: 1, Title: "Widget" }] } } };
      if (c.url.endsWith("/restrictedDataToken")) return { status: 200, body: { restrictedDataToken: "rdt1" } };
      if (c.url.endsWith("/171-1/address")) return { status: 200, body: { payload: { ShippingAddress: { Name: "Luca Verdi", AddressLine1: "Via Po 2", City: "Milano", PostalCode: "20100", StateOrRegion: "MI", CountryCode: "IT" } } } };
      if (c.url.includes("/listings/2021-08-01/items/SELLER1/WIDGET-1")) return { status: 200, body: { status: "ACCEPTED" } };
      return undefined;
    };
    const id = (await connect("amazon", { clientId: "c", clientSecret: "s", refreshToken: "r" }, { region: "eu", marketplaceId: "A11IL2PNWYXI5", sellerId: "SELLER1" }, { syncStock: true })).json().id;
    await stock(8);
    expect(await sync(id)).toMatchObject({ imported: 1, stockSent: 1 });
    expect((await orders())[0]).toMatchObject({ number: "AMZ-171-1", ship_to: { name: "Luca Verdi", city: "Milano" } });
    expect(calls.find((c) => c.url.endsWith("/171-1/address"))!.headers["x-amz-access-token"]).toBe("rdt1");
    expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({ patches: [{ path: "/attributes/fulfillment_availability", value: [{ quantity: 8 }] }] });
  });
});

describe("eBay", () => {
  it("imports orders still to ship and updates quantities in bulk; sandbox uses the sandbox host", async () => {
    script = (c) => {
      if (c.url.endsWith("/identity/v1/oauth2/token")) return { status: 200, body: { access_token: "v^1.1" } };
      if (c.url.includes("/sell/fulfillment/v1/order?filter=")) return { status: 200, body: { orders: [{ orderId: "12-345", creationDate: "2026-12-09T07:00:00.000Z", lastModifiedDate: "2026-12-09T07:05:00.000Z", cancelStatus: { cancelState: "NONE_REQUESTED" },
        lineItems: [{ sku: "WIDGET-1", quantity: 2, title: "Widget" }], fulfillmentStartInstructions: [{ shippingStep: { shipTo: { fullName: "Eva Neri", contactAddress: { addressLine1: "Via Sole 3", city: "Bari", postalCode: "70100", stateOrProvince: "BA", countryCode: "IT" }, primaryPhone: { phoneNumber: "+39080" } } } }] }] } };
      if (c.url.endsWith("/bulk_update_price_quantity")) return { status: 200, body: { responses: [{ sku: "WIDGET-1", statusCode: 200 }] } };
      return undefined;
    };
    const id = (await connect("ebay", { clientId: "c", clientSecret: "s", refreshToken: "r" }, {}, { syncStock: true, sandbox: true })).json().id;
    await stock(4);
    expect(await sync(id)).toMatchObject({ imported: 1, stockSent: 1 });
    expect((await orders())[0]).toMatchObject({ number: "EBAY-12-345", lines: [{ sku: "WIDGET-1", q: 2 }], ship_to: { city: "Bari" } });
    expect(calls[0].url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
    expect(calls.find((c) => c.url.endsWith("/bulk_update_price_quantity"))!.body).toEqual({ requests: [{ sku: "WIDGET-1", shipToLocationAvailability: { quantity: 4 } }] });
  });
});

describe("background sync and isolation", () => {
  it("syncDue picks up every switched-on channel once per interval, and companies never see each other's channels", async () => {
    script = (c) => (String((c.body as { query?: string })?.query).includes("orders(") ? { status: 200, body: { data: { orders: { pageInfo: { hasNextPage: false }, nodes: [shopifyOrder("2001")] } } } } : undefined);
    const id = (await connect("shopify", { accessToken: "t" }, { shop: "demo-store.myshopify.com" })).json().id;
    const s = svc();
    expect(await s.syncDue(runtimeDb())).toBe(1);
    expect((await orders()).map((x) => x.number)).toEqual(["SHOP-2001"]);
    expect(await s.syncDue(runtimeDb())).toBe(0); // claimed a moment ago
    const other = await seedWorld(owner, "other");
    const oc = (await login(app, other.users.Admin.email, "other")).cookie;
    expect((await req("GET", "/channels/accounts", oc)).json().accounts).toEqual([]);
    expect((await req("POST", `/channels/accounts/${id}/sync`, oc)).statusCode).toBe(404);
  });
});
