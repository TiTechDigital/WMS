import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createLimiter } from "../src/rate-limit.js";
import { login, PASSWORD, useApp, runtimeDb } from "./helpers.js";

const ctx = useApp();

describe("rate limiter", () => {
  it("allows up to the limit, then says how long to wait, then resets", () => {
    let t = 0;
    const l = createLimiter(3, 1000, () => t);
    expect([l.hit("a"), l.hit("a"), l.hit("a")]).toEqual([0, 0, 0]);
    expect(l.hit("a")).toBe(1);
    expect(l.hit("b")).toBe(0); // other keys unaffected
    t = 1001;
    expect(l.hit("a")).toBe(0);
  });
});

describe("hardening", () => {
  it("throttles sign-in attempts per address with Retry-After", async () => {
    const app = buildApp(runtimeDb(), { loginsPerIp: 3 });
    await app.ready();
    const go = () => app.inject({ method: "POST", url: "/auth/login", payload: { tenant: "acme", email: "nobody@acme.test", password: PASSWORD } });
    expect([(await go()).statusCode, (await go()).statusCode, (await go()).statusCode]).toEqual([401, 401, 401]);
    const r = await go();
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    await app.close();
  });
  it("adds security headers and forbids caching of API answers", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(r.headers).toMatchObject({ "x-content-type-options": "nosniff", "x-frame-options": "DENY", "cache-control": "no-store", "referrer-policy": "no-referrer" });
  });
  it("does not put credentials into logs", async () => {
    const lines: string[] = [];
    const app = buildApp(runtimeDb(), { logger: true, logStream: { write: (l: string) => void lines.push(l) } });
    await app.ready();
    const { cookie } = await login(app, ctx.world.users.Viewer.email);
    await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    await app.close();
    const out = lines.join("");
    expect(out).toContain("incoming request");
    expect(out).not.toContain(cookie.split("=")[1]);
    expect(out).not.toContain(PASSWORD);
  });
});

describe("realtime", () => {
  it("pushes a change event to other sessions of the same company only", async () => {
    const w = ctx.world;
    const app = buildApp(runtimeDb());
    await app.listen({ port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const a = (await login(app, w.users.Viewer.email)).cookie, writer = (await login(app, w.users.Supervisor.email)).cookie;
    const { seedWorld } = await import("./helpers.js");
    const other = await seedWorld(ctx.db, "globex");
    const o = (await login(app, other.users.Viewer.email, "globex")).cookie;

    const listen = async (cookie: string, ms: number) => {
      const ac = new AbortController();
      const res = await fetch(`${base}/events`, { headers: { cookie }, signal: ac.signal });
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      let text = "";
      const reader = res.body!.getReader();
      const done = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); } } catch { /* aborted */ } })();
      setTimeout(() => ac.abort(), ms);
      return { text: async () => { await done; return text; } };
    };
    const mine = await listen(a, 1500), theirs = await listen(o, 1500);
    await new Promise((r) => setTimeout(r, 300));
    const wr = await fetch(`${base}/sites/${w.siteId}/stock/movements`, { method: "POST", headers: { cookie: writer, "content-type": "application/json" }, body: JSON.stringify({ productId: w.productId, locationId: w.locationId, delta: 3, reason: "Receipt" }) });
    expect(wr.status).toBe(201);
    expect(await mine.text()).toContain("event: change");
    expect(await theirs.text()).not.toContain("event: change");
    await app.close();
  });
  it("refuses an event stream without a session", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/events" })).statusCode).toBe(401);
  });
});
