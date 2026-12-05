import { describe, expect, it } from "vitest";
import { PASSWORD, login, useApp } from "./helpers.js";
import { hashPassword, verifyPassword } from "../src/auth/password.js";

const ctx = useApp();

describe("passwords", () => {
  it("hashes with a random salt and verifies only the right password", async () => {
    const a = await hashPassword("secret-pass-1"), b = await hashPassword("secret-pass-1");
    expect(a).not.toBe(b);
    expect(await verifyPassword("secret-pass-1", a)).toBe(true);
    expect(await verifyPassword("secret-pass-2", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(a).not.toContain("secret-pass-1");
  });
});

describe("login and sessions", () => {
  it("signs in, sets a hardened cookie, and /auth/me returns the user", async () => {
    const { res, cookie } = await login(ctx.app, ctx.world.users.Operator.email);
    expect(res.statusCode).toBe(200);
    const set = String(res.headers["set-cookie"]);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Lax/i);
    const me = await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    expect(me.json()).toMatchObject({ role: "Operator", email: "operator@acme.test" });
    expect(me.json().siteIds).toEqual([ctx.world.siteId]);
  });
  it("never stores the session token itself", async () => {
    const { cookie } = await login(ctx.app, ctx.world.users.Viewer.email);
    const token = cookie.split("=")[1];
    const { rows } = await ctx.db.query("SELECT token_hash FROM sessions");
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toHaveLength(64);
  });
  it("gives the same answer for a wrong password and an unknown email", async () => {
    const a = await login(ctx.app, ctx.world.users.Viewer.email, "acme", "wrong-password");
    const b = await login(ctx.app, "nobody@acme.test");
    const c = await login(ctx.app, ctx.world.users.Viewer.email, "no-such-tenant");
    for (const r of [a, b, c]) expect(r.res.statusCode).toBe(401);
    expect(a.res.json()).toEqual(b.res.json());
    expect(b.res.json()).toEqual(c.res.json());
  });
  it("is case-insensitive on email and rejects requests without a session", async () => {
    expect((await login(ctx.app, "OPERATOR@ACME.TEST")).res.statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie: "wms_session=forged" } })).statusCode).toBe(401);
  });
  it("locks the account after repeated failures, even for the right password", async () => {
    for (let i = 0; i < 5; i++) await login(ctx.app, ctx.world.users.Manager.email, "acme", "bad-password-x");
    const ok = await login(ctx.app, ctx.world.users.Manager.email);
    // A paused account answers exactly like an unknown one: the response does not say that the account exists.
    const unknown = await login(ctx.app, "nobody@acme.test");
    expect(ok.res.statusCode).toBe(401);
    expect(ok.res.json()).toEqual(unknown.res.json());
    expect(ok.cookie).toBe("");
    const { rows } = await ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'login.%' ORDER BY id");
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["login.locked", "login.blocked"]));
  });
  it("ends a session that has been idle too long, and keeps one that is in use", async () => {
    const { cookie } = await login(ctx.app, ctx.world.users.Operator.email);
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(200);
    await ctx.db.query("UPDATE sessions SET last_seen_at = now() - interval '3 hours'");
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(401);
    const again = await login(ctx.app, ctx.world.users.Operator.email);
    await ctx.db.query("UPDATE sessions SET last_seen_at = now() - interval '90 minutes'");
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie: again.cookie } })).statusCode).toBe(200);
    expect(Number((await ctx.db.query("SELECT count(*) AS n FROM sessions WHERE last_seen_at > now() - interval '5 minutes'")).rows[0].n)).toBe(1); // the use moved the clock
  });
  it("logout ends the session on the server", async () => {
    const { cookie } = await login(ctx.app, ctx.world.users.Operator.email);
    await ctx.app.inject({ method: "POST", url: "/auth/logout", headers: { cookie } });
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(401);
  });
  it("rejects expired sessions and deactivated users", async () => {
    const { cookie } = await login(ctx.app, ctx.world.users.Operator.email);
    await ctx.db.query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(401);
    const again = await login(ctx.app, ctx.world.users.Operator.email);
    await ctx.db.query("UPDATE users SET active = false WHERE id = $1", [ctx.world.users.Operator.id]);
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie: again.cookie } })).statusCode).toBe(401);
    expect((await login(ctx.app, ctx.world.users.Operator.email)).res.statusCode).toBe(401);
  });
  it("refuses state-changing requests from an unknown origin", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/auth/login", headers: { origin: "https://evil.example" }, payload: { tenant: "acme", email: "x@y.zz", password: PASSWORD } });
    expect(res.statusCode).toBe(403);
  });
  it("validates the login body", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/auth/login", payload: { tenant: "acme" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("invalid_request");
  });
});
