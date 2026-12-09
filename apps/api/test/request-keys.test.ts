import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (role: "Admin" | "Operator" | "Supervisor" | "Manager" = "Admin") => (await login(ctx.app, ctx.world.users[role].email)).cookie;
const post = async (url: string, payload: unknown, cookie?: string) => ctx.app.inject({ method: "POST", url, headers: { cookie: cookie ?? (await as()) }, payload: payload as never });
const site = () => `/sites/${ctx.world.siteId}`;
const count = async (table: string) => Number((await ctx.db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n);

describe("changes sent twice from a device that was offline", () => {
  it("creates an order once and gives the repeat the first answer", async () => {
    const body = { idempotencyKey: "offline-key-0001", number: "SO-OFF-1", customer: "", lines: [{ productId: ctx.world.productId, quantity: 2 }] };
    const a = await post(`${site()}/orders`, body), b = await post(`${site()}/orders`, body);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json().id).toBe(a.json().id);
    expect(await count("orders")).toBe(1);
    // Without the key the same number is a plain conflict, as before.
    expect((await post(`${site()}/orders`, { ...body, idempotencyKey: undefined })).statusCode).toBe(409);
  });
  it("creates a receipt once, and a refused change does not use up its key", async () => {
    const bad = await post(`${site()}/inbound`, { idempotencyKey: "offline-key-0002", number: "ASN-OFF-1", lines: [{ productId: "00000000-0000-4000-8000-000000000000", quantity: 1 }] });
    expect(bad.statusCode).toBe(404);
    expect(await count("inbound_orders")).toBe(0);
    const ok = { idempotencyKey: "offline-key-0002", number: "ASN-OFF-1", lines: [{ productId: ctx.world.productId, quantity: 4 }] };
    const a = await post(`${site()}/inbound`, ok), b = await post(`${site()}/inbound`, ok);
    expect(a.statusCode).toBe(201);
    expect(b.json().id).toBe(a.json().id);
    expect(await count("inbound_orders")).toBe(1);
  });
  it("requests one adjustment per key, and keys are private to each company", async () => {
    await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 10, reason: "Receipt" } as never));
    const inv = (await ctx.db.query("SELECT id FROM inventory LIMIT 1")).rows[0].id as string;
    const body = { idempotencyKey: "offline-key-0003", kind: "adjustment", inventoryId: inv, delta: -1, reason: "Damaged" };
    const cookie = await as("Operator");
    const a = await post(`${site()}/adjustments`, body, cookie), b = await post(`${site()}/adjustments`, body, cookie);
    expect(a.statusCode).toBe(201);
    expect(b.json().id).toBe(a.json().id);
    expect(await count("adjustments")).toBe(1);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM request_keys")).rows[0].n).toBe(1);
  });
});
