import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const site = (p: string) => `/sites/${ctx.world.siteId}${p}`;
const call = (method: "GET" | "POST", url: string, cookie?: string, payload?: object) => ctx.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload: payload as never });

async function shipment() {
  await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 20, reason: "Receipt" }));
  const sup = await as("Supervisor"), op = await as("Operator");
  const o = (await call("POST", site("/orders"), sup, { number: "SO-TRK", customer: "Mario Rossi", shipTo: { name: "Mario Rossi", street1: "Via Segreta 12", city: "Torino", postalCode: "10100", country: "it", email: "mario@example.com", phone: "+39 333 1234567" }, lines: [{ productId: ctx.world.productId, quantity: 2 }] })).json().id as string;
  await call("POST", site(`/orders/${o}/allocate`), sup);
  const id = (await call("POST", site("/shipments"), op, { number: "SHP-TRK", orderId: o, carrier: "UPS", service: "Ground", cost: 9, transitDays: 3, cartons: [{ cartonCode: "BX", weightKg: 1, tracking: "1Z999AA10000000777", items: [{ productId: ctx.world.productId, quantity: 2 }] }] })).json().id as string;
  return { id, op, sup };
}
const token = async (id: string, cookie: string) => ((await call("POST", site(`/shipments/${id}/tracking-link`), cookie, {})).json().url as string).split("/track/")[1];

describe("customer tracking page", () => {
  it("is reachable with the link alone and shows nothing private", async () => {
    const { id, op } = await shipment();
    const made = (await call("POST", site(`/shipments/${id}/tracking-link`), op, {})).json();
    expect(made.enabled).toBe(true);
    expect(made.url).toMatch(/\/track\/[0-9a-f-]{36}\./);
    expect(made.customerEmail).toBe("mario@example.com");
    const t = made.url.split("/track/")[1];
    const r = await call("GET", `/public/track/${t}`); // no cookie at all
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ number: "SHP-TRK", order: "SO-TRK", carrier: "UPS", status: "created", destination: { city: "Torino", country: "IT" }, canFollow: true });
    expect(b.parcels).toEqual([{ seq: 1, tracking: "1Z999AA10000000777", url: null }]);
    expect(b.estimatedDelivery).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const raw = r.body;
    for (const secret of ["Via Segreta", "mario@example.com", "+39 333", "10100", "Mario"]) expect(raw).not.toContain(secret);
    expect(r.headers["cache-control"]).toBe("no-store");
    // asking again gives the same link
    expect((await call("GET", site(`/shipments/${id}/tracking-link`), op)).json().url).toBe(made.url);
  });

  it("refuses wrong, switched-off, rotated and voided links; staff need the right permission", async () => {
    const { id, op, sup } = await shipment();
    const t = await token(id, op);
    expect((await call("GET", `/public/track/${t.slice(0, -2)}xx`)).statusCode).toBe(404);
    expect((await call("GET", `/public/track/nonsense-nonsense-nonsense-nonsense-nonsense`)).statusCode).toBe(404);
    expect((await call("POST", site(`/shipments/${id}/tracking-link`), await as("Viewer"), {})).statusCode).toBe(403);
    expect((await call("GET", site(`/shipments/${id}/tracking-link`))).statusCode).toBe(401);

    await call("POST", site(`/shipments/${id}/tracking-link`), op, { enabled: false });
    expect((await call("GET", `/public/track/${t}`)).statusCode).toBe(403);
    await call("POST", site(`/shipments/${id}/tracking-link`), op, { enabled: true });
    expect((await call("GET", `/public/track/${t}`)).statusCode).toBe(200);

    const t2 = (await call("POST", site(`/shipments/${id}/tracking-link`), sup, { rotate: true })).json().url.split("/track/")[1];
    expect(t2).not.toBe(t);
    expect((await call("GET", `/public/track/${t}`)).statusCode).toBe(404); // the old address is dead
    expect((await call("GET", `/public/track/${t2}`)).statusCode).toBe(200);

    await call("POST", site(`/shipments/${id}/void`), op);
    const v = (await call("GET", `/public/track/${t2}`)).json();
    expect(v).toMatchObject({ voided: true, status: "voided", estimatedDelivery: null, canFollow: false });
  });

  it("shows the carrier events and where delivery happened", async () => {
    const { id, op } = await shipment();
    const t = await token(id, op);
    const w = ctx.world;
    await ctx.db.query("INSERT INTO tracking_events(tenant_id, shipment_id, tracking, status, description, location, occurred_at) VALUES ($1,$2,'1Z999AA10000000777','in_transit','Departed hub','Milano','2030-01-02T10:00:00Z'), ($1,$2,'1Z999AA10000000777','delivered','Delivered','Torino','2030-01-04T09:00:00Z')", [w.tenantId, id]);
    await ctx.db.query("UPDATE shipments SET tracking_status = 'delivered' WHERE id = $1", [id]);
    const b = (await call("GET", `/public/track/${t}`)).json();
    expect(b.events.map((e: { status: string }) => e.status)).toEqual(["delivered", "in_transit"]); // newest first
    expect(b).toMatchObject({ status: "delivered", canFollow: false, estimatedDelivery: null });
    expect(new Date(b.deliveredAt).toISOString()).toBe("2030-01-04T09:00:00.000Z");
  });

  it("subscribes an email once, emails on a new state, and unsubscribes with the private link", async () => {
    const { id, op } = await shipment();
    const t = await token(id, op);
    expect((await call("POST", `/public/track/${t}/subscribe`, undefined, { email: "nope" })).statusCode).toBe(400);
    expect((await call("POST", `/public/track/${t}/subscribe`, undefined, { email: "Mario@Example.com", locale: "it" })).statusCode).toBe(201);
    expect((await call("POST", `/public/track/${t}/subscribe`, undefined, { email: "mario@example.com" })).statusCode).toBe(201);
    const rows = (await ctx.db.query("SELECT id, email, locale, unsub_secret, notified_status FROM tracking_subscriptions WHERE shipment_id = $1", [id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "mario@example.com", notified_status: "created" });

    const { notifySubscribers } = await import("../src/services/tracking-sync.js");
    expect(await notifySubscribers(ctx.db, ctx.world.tenantId, id, "in_transit")).toBe(1);
    expect(await notifySubscribers(ctx.db, ctx.world.tenantId, id, "in_transit")).toBe(0); // once per state
    expect(await notifySubscribers(ctx.db, ctx.world.tenantId, id, "created")).toBe(0); // nothing to say about "created"

    const wrong = await call("POST", `/public/track/${t}/unsubscribe`, undefined, { sub: `${rows[0].id}.${"x".repeat(32)}` });
    expect(wrong.json()).toEqual({ unsubscribed: true });
    expect((await ctx.db.query("SELECT 1 FROM tracking_subscriptions WHERE shipment_id = $1", [id])).rowCount).toBe(1); // wrong secret: still subscribed
    await call("POST", `/public/track/${t}/unsubscribe`, undefined, { sub: `${rows[0].id}.${rows[0].unsub_secret}` });
    expect((await ctx.db.query("SELECT 1 FROM tracking_subscriptions WHERE shipment_id = $1", [id])).rowCount).toBe(0);
  });

  it("can email the link to the customer from the staff side", async () => {
    const { id, op } = await shipment();
    const r = await call("POST", site(`/shipments/${id}/tracking-link/send`), op, { email: "mario@example.com" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveProperty("sent"); // false without a mail key; the link exists either way
    expect((await call("GET", site(`/shipments/${id}/tracking-link`), op)).json().url).toMatch(/\/track\//);
    expect((await call("POST", site(`/shipments/${id}/tracking-link/send`), op, { email: "bad" })).statusCode).toBe(400);
  });
});
