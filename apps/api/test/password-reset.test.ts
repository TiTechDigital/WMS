import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login, useApp } from "./helpers.js";

const ctx = useApp();
type Sent = { to: string[]; subject: string; text: string };
let sent: Sent[];
let reply: { ok: boolean; status: number; body: unknown };

beforeEach(() => {
  sent = [];
  reply = { ok: true, status: 200, body: { id: "msg_1" } };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return { ok: reply.ok, status: reply.status, json: async () => reply.body };
  }));
});
afterEach(() => vi.unstubAllGlobals());

const forgot = (email: string, tenant = "acme") => ctx.app.inject({ method: "POST", url: "/auth/forgot", payload: { tenant, email } });
const tokenOf = (m: Sent) => /token=([a-f0-9]{64})/.exec(m.text)![1];

describe("forgotten password", () => {
  it("emails a one-time link, and the new password works while the old one does not", async () => {
    const email = ctx.world.users.Manager.email;
    expect((await forgot(email)).statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([email]);
    expect(sent[0].text).toContain("https://app.test/reset-password?token=");
    const token = tokenOf(sent[0]);

    const res = await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token, password: "a brand new passphrase" } });
    expect(res.statusCode).toBe(200);
    expect((await login(ctx.app, email)).res.statusCode).toBe(401);
    expect((await login(ctx.app, email, "acme", "a brand new passphrase")).res.statusCode).toBe(200);
    // The link works once.
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token, password: "another passphrase here" } })).statusCode).toBe(400);
  });

  it("answers the same for an unknown email and sends nothing", async () => {
    const known = await forgot(ctx.world.users.Viewer.email);
    const unknown = await forgot("nobody@acme.test");
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toEqual(known.json());
    expect(sent.map((m) => m.to[0])).toEqual([ctx.world.users.Viewer.email]);
  });

  it("sends at most one email a minute for an account", async () => {
    await forgot(ctx.world.users.Admin.email);
    await forgot(ctx.world.users.Admin.email);
    expect(sent).toHaveLength(1);
  });

  it("a newer request replaces the older link", async () => {
    const email = ctx.world.users.Operator.email;
    await forgot(email);
    const first = tokenOf(sent[0]);
    await ctx.db.query("UPDATE password_resets SET created_at = now() - interval '5 minutes'");
    await forgot(email);
    expect(sent).toHaveLength(2);
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: first, password: "a brand new passphrase" } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: tokenOf(sent[1]), password: "a brand new passphrase" } })).statusCode).toBe(200);
  });

  it("refuses an expired link, a made-up link and a weak password", async () => {
    const email = ctx.world.users.Manager.email;
    await forgot(email);
    const token = tokenOf(sent[0]);
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token, password: "short" } })).statusCode).toBe(400);
    await ctx.db.query("UPDATE password_resets SET expires_at = now() - interval '1 minute'");
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token, password: "a brand new passphrase" } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: "f".repeat(64), password: "a brand new passphrase" } })).statusCode).toBe(400);
  });

  it("signs the user out everywhere and clears a lock", async () => {
    const email = ctx.world.users.Manager.email;
    const { cookie } = await login(ctx.app, email);
    await ctx.db.query("UPDATE users SET locked_until = now() + interval '10 minutes', failed_logins = 3 WHERE email = $1", [email]);
    await forgot(email);
    await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: tokenOf(sent[0]), password: "a brand new passphrase" } });
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(401);
    expect((await login(ctx.app, email, "acme", "a brand new passphrase")).res.statusCode).toBe(200);
  });

  it("does not store the token itself", async () => {
    await forgot(ctx.world.users.Manager.email);
    const token = tokenOf(sent[0]);
    const rows = (await ctx.db.query("SELECT token_hash FROM password_resets")).rows;
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].token_hash).toHaveLength(64);
  });

  it("still answers when the mail provider refuses", async () => {
    reply = { ok: false, status: 403, body: { message: "domain not verified" } };
    expect((await forgot(ctx.world.users.Manager.email)).statusCode).toBe(200);
    const a = await ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'password.%'");
    expect(a.rows.map((r) => r.action)).toContain("password.reset_mail_failed");
  });
});

describe("test email", () => {
  it("lets an admin send one to themselves and nobody else", async () => {
    const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
    const ok = await ctx.app.inject({ method: "POST", url: "/admin/test-email", headers: { cookie: admin } });
    expect(ok.statusCode).toBe(200);
    expect(sent[0].to).toEqual([ctx.world.users.Admin.email]);
    const mgr = (await login(ctx.app, ctx.world.users.Manager.email)).cookie;
    expect((await ctx.app.inject({ method: "POST", url: "/admin/test-email", headers: { cookie: mgr } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "POST", url: "/admin/test-email" })).statusCode).toBe(401);
  });
  it("reports a provider refusal instead of pretending it worked", async () => {
    reply = { ok: false, status: 403, body: { message: "domain not verified" } };
    const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
    const r = await ctx.app.inject({ method: "POST", url: "/admin/test-email", headers: { cookie: admin } });
    expect(r.statusCode).toBe(502);
    expect(r.json().message).toContain("domain not verified");
  });
});
