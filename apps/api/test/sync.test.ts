import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";
import { login, useApp, runtimeDb } from "./helpers.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Manager") => (await login(ctx.app, ctx.world.users[r].email)).cookie;

describe("sync", () => {
  it("returns what the separate endpoints return, in one request", async () => {
    const mgr = await as("Manager");
    const sync = (await ctx.app.inject({ method: "GET", url: "/sync", headers: { cookie: mgr } })).json().responses;
    const sid = ctx.world.siteId;
    for (const p of ["/sites", "/products", `/sites/${sid}/inventory`, `/sites/${sid}/locations`, `/sites/${sid}/orders`, "/invoices"]) {
      expect(sync[p], p).toEqual((await ctx.app.inject({ method: "GET", url: p, headers: { cookie: mgr } })).json());
    }
    expect(Object.keys(sync).filter((k) => k.startsWith(`/sites/${sid}/`))).toHaveLength(17);
  });
  it("keeps the permission rules: a viewer gets null for what a viewer cannot read", async () => {
    const sync = (await ctx.app.inject({ method: "GET", url: "/sync", headers: { cookie: await as("Viewer") } })).json().responses;
    expect(sync["/invoices"]).toBeNull();
    expect(sync["/products"].products).toHaveLength(1);
  });
  it("refuses a sync request if the browser switched accounts", async () => {
    const cookie = await as("Manager");
    const account = `${ctx.world.tenantId}:${ctx.world.users.Manager.id}`;
    const sync = (expected: string) => ctx.app.inject({ method: "GET", url: "/sync", headers: { cookie, "x-stokka-account": expected } });
    expect((await sync(account)).statusCode).toBe(200);
    expect((await sync(`${ctx.world.tenantId}:${ctx.world.users.Viewer.id}`)).statusCode).toBe(401);
  });
  it("needs a session", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/sync" })).statusCode).toBe(401);
  });
  it("does not use up the rate limit, and the internal header cannot be forged to skip it", async () => {
    const db = createPool();
    const app = buildApp(runtimeDb(), { requestsPerMinute: 8 });
    await app.ready();
    const { cookie } = await login(app, ctx.world.users.Manager.email);
    for (let i = 0; i < 5; i++) expect((await app.inject({ method: "GET", url: "/sync", headers: { cookie } })).statusCode).toBe(200);
    const forged = [];
    for (let i = 0; i < 12; i++) forged.push((await app.inject({ method: "GET", url: "/products", headers: { cookie, "x-internal-sync": "guess" } })).statusCode);
    expect(forged).toContain(429);
    await app.close(); await db.end();
  });
});

describe("ping", () => {
  it("answers without a session and without the database", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/ping" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true });
  });
});
