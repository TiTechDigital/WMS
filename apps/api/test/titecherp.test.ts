import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login, useApp } from "./helpers.js";
import { withTx } from "../src/db.js";
import { postMovement } from "../src/services/ledger.js";

const ctx = useApp();
const token = "staging-test-token-for-erp-only-123";
const headers = { authorization: `Bearer ${token}` };
const url = "/integrations/titecherp/orders";
const payload = {
  number: "TT-1234567890abcdef1234567890abcdef",
  customer: "Example Customer",
  lines: [{ sku: "WIDGET-1", quantity: 3 }],
};

beforeEach(() => {
  vi.stubEnv("TITECHERP_TENANT_ID", ctx.world.tenantId);
  vi.stubEnv("TITECHERP_SITE_ID", ctx.world.siteId);
  vi.stubEnv("TITECHERP_TOKEN", token);
});
afterEach(() => vi.unstubAllEnvs());

describe("TiTechERP order connector", () => {
  it("authenticates, imports once and rejects changed or unfulfillable requests", async () => {
    expect((await ctx.app.inject({ method: "POST", url, payload })).statusCode).toBe(401);
    const bad = { ...payload, lines: [{ sku: "UNKNOWN", quantity: 3 }] };
    expect((await ctx.app.inject({ method: "POST", url, headers, payload: bad })).statusCode).toBe(422);
    const results = await Promise.all([1, 2].map(() => ctx.app.inject({ method: "POST", url, headers, payload })));
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 201]);
    expect(results[0].json().id).toBe(results[1].json().id);
    expect((await ctx.db.query("SELECT COUNT(*) AS count FROM order_lines")).rows[0].count).toBe(1);
    expect((await ctx.app.inject({
      method: "POST", url, headers, payload: { ...payload, lines: [{ sku: "WIDGET-1", quantity: 4 }] },
    })).statusCode).toBe(409);
    vi.stubEnv("TITECHERP_SITE_ID", "33333333-3333-4333-8333-333333333333");
    expect((await ctx.app.inject({ method: "GET", url: `${url}/${payload.number}`, headers })).statusCode).toBe(404);
  });

  it("returns confirmed quantities after they leave stock through the normal workflow", async () => {
    const w = ctx.world;
    await withTx(ctx.db, (tx) => postMovement(tx, {
      tenantId: w.tenantId, siteId: w.siteId, productId: w.productId, locationId: w.locationId, delta: 5, reason: "Receipt",
    }));
    const response = await ctx.app.inject({ method: "POST", url, headers, payload });
    expect(response.statusCode).toBe(201);
    const status = () => ctx.app.inject({ method: "GET", url: `${url}/${payload.number}`, headers });
    expect((await status()).json()).toMatchObject({ status: "new", shippedLines: null });
    const admin = { cookie: (await login(ctx.app, w.users.Admin.email)).cookie };
    const order = `/sites/${w.siteId}/orders/${response.json().id}`;
    const lineId = (await ctx.db.query("SELECT id FROM order_lines")).rows[0].id;
    expect((await ctx.app.inject({ method: "POST", url: order + "/lines", headers: admin,
      payload: { lines: [{ lineId, quantity: 2 }] } })).statusCode).toBe(409);
    for (const action of ["allocate", "pick", "ship"]) {
      expect((await ctx.app.inject({ method: "POST", url: order + "/" + action, headers: admin })).statusCode).toBe(200);
    }
    expect((await status()).json()).toMatchObject({
      status: "shipped",
      shippedLines: [{ sku: "WIDGET-1", quantity: 3 }],
    });
    expect((await ctx.db.query("SELECT total FROM inventory")).rows[0].total).toBe(2);
  });
});
