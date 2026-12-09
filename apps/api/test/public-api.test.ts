import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";
import { dispatchDue, sign } from "../src/services/automation.js";

const ctx = useApp();
const admin = async () => (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
async function mkKey(scopes: string[], extra: Record<string, unknown> = {}) {
  const r = await ctx.app.inject({ method: "POST", url: "/api-keys", headers: { cookie: await admin() }, payload: { name: "ERP", scopes, ...extra } });
  expect(r.statusCode).toBe(201);
  return r.json() as { id: string; key: string; prefix: string };
}
const ALL = ["products:read", "products:write", "stock:read", "orders:read", "orders:write", "inbound:read", "inbound:write", "shipments:read", "webhooks:manage", "edi:read", "edi:write"];
const api = (key: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method, url, headers: { authorization: `Bearer ${key}`, ...headers }, payload: payload as never });
const stock = (qty: number) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: qty, reason: "Receipt" } as never));

describe("API keys", () => {
  it("shows the secret once, stores only a hash, and refuses bad, revoked, expired and under-scoped keys", async () => {
    const k = await mkKey(["products:read"]);
    expect(k.key).toMatch(/^stk_live_[A-Za-z0-9_-]{43}$/);
    const stored = (await ctx.db.query("SELECT * FROM api_keys")).rows[0];
    expect(JSON.stringify(stored)).not.toContain(k.key);
    const list = (await ctx.app.inject({ method: "GET", url: "/api-keys", headers: { cookie: await admin() } })).json();
    expect(JSON.stringify(list)).not.toContain(k.key);
    expect(list.keys[0]).toMatchObject({ name: "ERP", prefix: k.prefix, revokedAt: null });
    expect((await api(k.key, "GET", "/v1/products")).statusCode).toBe(200);
    expect((await api(k.key, "GET", "/v1/orders")).json().error).toBe("insufficient_scope");
    expect((await ctx.app.inject({ method: "GET", url: "/v1/products" })).statusCode).toBe(401);
    expect((await api("stk_live_" + "A".repeat(43), "GET", "/v1/products")).json().error).toBe("bad_key");
    await ctx.db.query("UPDATE api_keys SET expires_at = now() - interval '1 minute'");
    expect((await api(k.key, "GET", "/v1/products")).json().error).toBe("key_expired");
    await ctx.db.query("UPDATE api_keys SET expires_at = NULL");
    expect((await ctx.app.inject({ method: "POST", url: `/api-keys/${k.id}/revoke`, headers: { cookie: await admin() } })).statusCode).toBe(200);
    expect((await api(k.key, "GET", "/v1/products")).json().error).toBe("key_revoked");
    expect((await ctx.db.query("SELECT last_used_at FROM api_keys")).rows[0].last_used_at).not.toBeNull();
  });
  it("needs settings.edit to manage keys", async () => {
    const op = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
    expect((await ctx.app.inject({ method: "POST", url: "/api-keys", headers: { cookie: op }, payload: { name: "x", scopes: ["products:read"] } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "POST", url: "/api-keys", headers: { cookie: await admin() }, payload: { name: "x", scopes: ["root"] } })).statusCode).toBe(400);
  });
  it("does not let one company's key see another's data", async () => {
    const other = (await ctx.db.query("INSERT INTO tenants(slug, name) VALUES ('other','Other') RETURNING id")).rows[0].id;
    await ctx.db.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1,'SECRET-1','Hidden')", [other]);
    const k = await mkKey(ALL);
    const list = (await api(k.key, "GET", "/v1/products")).json();
    expect(list.data.map((p: { sku: string }) => p.sku)).toEqual(["WIDGET-1"]);
    expect((await api(k.key, "GET", "/v1/products/SECRET-1")).statusCode).toBe(404);
  });
});

describe("public API", () => {
  it("reads and writes products, and reports stock", async () => {
    const k = await mkKey(ALL);
    expect((await api(k.key, "PUT", "/v1/products/GADGET-2", { name: "Gadget", gtin: "4006381333931", unitPrice: 9.5 })).statusCode).toBe(201);
    expect((await api(k.key, "PUT", "/v1/products/GADGET-2", { name: "Gadget v2" })).json()).toEqual({ sku: "GADGET-2", created: false });
    expect((await api(k.key, "GET", "/v1/products/GADGET-2")).json()).toMatchObject({ name: "Gadget v2", gtin: "4006381333931", unitPrice: 9.5 });
    expect((await api(k.key, "PUT", "/v1/products/WIDGET-1", { name: "W", gtin: "4006381333931" })).json().error).toBe("duplicate_gtin");
    await stock(10);
    const inv = (await api(k.key, "GET", "/v1/inventory?sku=WIDGET-1")).json();
    expect(inv.data).toEqual([{ sku: "WIDGET-1", name: "Widget", onHand: 10, reserved: 0, available: 10, onHold: 0 }]);
    const page = (await api(k.key, "GET", "/v1/products?limit=1")).json();
    expect(page.data).toHaveLength(1);
    expect(page.nextAfter).toBe("GADGET-2");
    expect((await api(k.key, "GET", `/v1/products?limit=1&after=${page.nextAfter}`)).json().data[0].sku).toBe("WIDGET-1");
  });

  it("creates, lists and cancels orders, with idempotent retries", async () => {
    const k = await mkKey(ALL);
    const body = { number: "WEB-1", customer: "Acme", lines: [{ sku: "WIDGET-1", quantity: 3 }] };
    const r1 = await api(k.key, "POST", "/v1/orders", body, { "idempotency-key": "retry-key-1" });
    expect(r1.statusCode).toBe(201);
    const r2 = await api(k.key, "POST", "/v1/orders", body, { "idempotency-key": "retry-key-1" });
    expect(r2.statusCode).toBe(201);
    expect(r2.headers["idempotent-replayed"]).toBe("true");
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n).toBe(1);
    expect((await api(k.key, "POST", "/v1/orders", { ...body, number: "WEB-2" }, { "idempotency-key": "retry-key-1" })).json().error).toBe("idempotency_mismatch");
    expect((await api(k.key, "POST", "/v1/orders", body)).json().error).toBe("duplicate_number");
    expect((await api(k.key, "POST", "/v1/orders", { number: "WEB-3", lines: [{ sku: "NOPE", quantity: 1 }] })).json().error).toBe("unknown_product");
    expect((await api(k.key, "POST", "/v1/orders", { number: "WEB-4", lines: [{ quantity: 1 }] })).statusCode).toBe(400);
    const got = (await api(k.key, "GET", "/v1/orders/WEB-1")).json();
    expect(got).toMatchObject({ number: "WEB-1", status: "new", customer: "Acme", lines: [{ sku: "WIDGET-1", quantity: 3 }] });
    expect((await api(k.key, "GET", "/v1/orders?status=open")).json().data).toHaveLength(1);
    expect((await api(k.key, "POST", "/v1/orders/WEB-1/cancel")).json()).toEqual({ number: "WEB-1", status: "cancelled" });
    expect((await api(k.key, "POST", "/v1/orders/WEB-1/cancel")).json().error).toBe("wrong_status");
    expect((await api(k.key, "GET", "/v1/orders/NOPE")).statusCode).toBe(404);
  });

  it("needs a site when there are several, and a site-limited key stays in its site", async () => {
    const s2 = (await ctx.db.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,'MIL','Milan') RETURNING id", [ctx.world.tenantId])).rows[0].id;
    const k = await mkKey(ALL);
    const r = await api(k.key, "GET", "/v1/orders");
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toBe("site_required");
    expect((await api(k.key, "GET", "/v1/orders?site=MIL")).statusCode).toBe(200);
    const scoped = await mkKey(ALL, { siteId: ctx.world.siteId });
    expect((await api(scoped.key, "GET", "/v1/orders")).statusCode).toBe(200);
    expect((await api(scoped.key, "GET", "/v1/orders?site=MIL")).statusCode).toBe(422);
    void s2;
  });

  it("announces inbound deliveries", async () => {
    const k = await mkKey(ALL);
    expect((await api(k.key, "POST", "/v1/inbound", { number: "ASN-1", supplier: "S", lines: [{ sku: "WIDGET-1", quantity: 5 }] })).statusCode).toBe(201);
    expect((await api(k.key, "GET", "/v1/inbound")).json().data[0]).toMatchObject({ number: "ASN-1", lines: [{ sku: "WIDGET-1", expected: 5, received: 0 }] });
  });

  it("serves the OpenAPI document without a key", async () => {
    const doc = (await ctx.app.inject({ method: "GET", url: "/v1/openapi.json" })).json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(Object.keys(doc.paths)).toContain("/v1/orders");
  });
});

describe("webhooks through the API", () => {
  it("subscribes, delivers signed events for orders made through any door, and refuses unsafe URLs", async () => {
    const k = await mkKey(ALL);
    expect((await api(k.key, "POST", "/v1/webhooks", { name: "x", url: "http://127.0.0.1/hook", events: ["order.created"] })).json().error).toBe("bad_url");
    const sub = (await api(k.key, "POST", "/v1/webhooks", { name: "erp", url: "https://203.0.113.10/hook", events: ["order.created", "order.cancelled"] })).json();
    expect(sub.secret).toBeTruthy();
    await api(k.key, "POST", "/v1/orders", { number: "WH-1", lines: [{ sku: "WIDGET-1", quantity: 1 }] });
    const sup = (await login(ctx.app, ctx.world.users.Supervisor.email)).cookie;
    await ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/orders`, headers: { cookie: sup }, payload: { number: "WH-2", customer: "", lines: [{ productId: ctx.world.productId, quantity: 1 }] } });
    const sent: { headers: Record<string, string>; body: string }[] = [];
    await dispatchDue(ctx.db, { post: async (_u, headers, body) => { sent.push({ headers, body }); return 200; }, lookup: async () => ["203.0.113.10"] });
    expect(sent.map((s) => JSON.parse(s.body).order).sort()).toEqual(["WH-1", "WH-2"]);
    const s = sent[0];
    expect(s.headers["x-stokka-signature"]).toBe(sign(sub.secret, s.headers["x-stokka-timestamp"], s.body));
    expect((await api(k.key, "GET", "/v1/webhooks")).json().data[0]).toMatchObject({ name: "erp", active: true });
    expect((await api(k.key, "DELETE", `/v1/webhooks/${sub.id}`)).statusCode).toBe(200);
    expect((await api(k.key, "GET", "/v1/webhooks")).json().data).toEqual([]);
  });
  it("can replay a delivery and rotate a secret from the settings screen", async () => {
    const k = await mkKey(ALL);
    const sub = (await api(k.key, "POST", "/v1/webhooks", { name: "erp", url: "https://203.0.113.10/hook", events: ["order.created"] })).json();
    await api(k.key, "POST", "/v1/orders", { number: "WH-1", lines: [{ sku: "WIDGET-1", quantity: 1 }] });
    const cookie = await admin();
    const d = (await ctx.app.inject({ method: "GET", url: "/automation/deliveries", headers: { cookie } })).json().deliveries[0];
    expect((await ctx.app.inject({ method: "POST", url: `/automation/deliveries/${d.id}/replay`, headers: { cookie } })).statusCode).toBe(200);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM automation_deliveries")).rows[0].n).toBe(2);
    const rot = (await ctx.app.inject({ method: "POST", url: `/automation/endpoints/${sub.id}/rotate-secret`, headers: { cookie } })).json();
    expect(rot.secret).not.toBe(sub.secret);
  });
});

describe("shipments and tracking", () => {
  it("lists shipments with cartons and tracking events", async () => {
    const k = await mkKey(ALL);
    const w = ctx.world;
    const o = (await ctx.db.query("INSERT INTO orders(tenant_id, site_id, number, customer, status) VALUES ($1,$2,'SO-9','C','shipped') RETURNING id", [w.tenantId, w.siteId])).rows[0].id;
    const s = (await ctx.db.query("INSERT INTO shipments(tenant_id, site_id, number, order_id, carrier, service, tracking_status) VALUES ($1,$2,'SH-1',$3,'DHL','Express','in_transit') RETURNING id", [w.tenantId, w.siteId, o])).rows[0].id;
    await ctx.db.query("INSERT INTO shipment_cartons(tenant_id, shipment_id, seq, carton_code, weight_kg, tracking, items) VALUES ($1,$2,1,'C1',2.5,'TRK123456','[]')", [w.tenantId, s]);
    await ctx.db.query("INSERT INTO tracking_events(tenant_id, shipment_id, tracking, status, description, occurred_at) VALUES ($1,$2,'TRK123456','in_transit','Departed hub', now())", [w.tenantId, s]);
    const res = await api(k.key, "GET", "/v1/shipments?order=SO-9"); if (res.statusCode !== 200) console.log(res.body);
    const list = res.json().data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ number: "SH-1", orderNumber: "SO-9", carrier: "DHL", trackingStatus: "in_transit", cartons: [{ carton: "C1", tracking: "TRK123456", weightKg: 2.5 }] });
    expect((await api(k.key, "GET", "/v1/shipments/SH-1")).json().number).toBe("SH-1");
    expect((await api(k.key, "GET", "/v1/shipments/SH-1/events")).json().data[0]).toMatchObject({ tracking: "TRK123456", description: "Departed hub" });
    expect((await api(k.key, "GET", "/v1/shipments/NOPE")).statusCode).toBe(404);
  });
});
