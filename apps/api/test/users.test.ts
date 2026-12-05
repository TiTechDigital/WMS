import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { login, useApp } from "./helpers.js";

const ctx = useApp();
type Sent = { to: string[]; subject: string; text: string };
let sent: Sent[];

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ id: "msg_1" }) };
  }));
});
afterEach(() => vi.unstubAllGlobals());

const as = async (role: "Admin" | "Manager" | "Operator") => (await login(ctx.app, ctx.world.users[role].email)).cookie;
const call = (cookie: string, method: "GET" | "POST" | "PATCH", url: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });
const tokenOf = (m: Sent) => /token=([a-f0-9]{64})/.exec(m.text)![1];
const invite = (cookie: string, extra: object = {}) =>
  call(cookie, "POST", "/users", { email: "Nina@Acme.Test", name: "Nina Rossi", role: "Operator", siteIds: [ctx.world.siteId], ...extra });

describe("who may manage users", () => {
  it("only an Admin", async () => {
    for (const role of ["Manager", "Operator"] as const) {
      const c = await as(role);
      expect((await call(c, "GET", "/users")).statusCode).toBe(403);
      expect((await invite(c)).statusCode).toBe(403);
    }
    expect((await call("", "GET", "/users")).statusCode).toBe(401);
    expect((await call(await as("Admin"), "GET", "/users")).json().users).toHaveLength(5);
  });
});

describe("inviting someone", () => {
  it("creates the account, emails a link, and the person chooses their own password", async () => {
    const admin = await as("Admin");
    const res = await invite(admin, { hiddenModules: ["returns"], extraModules: ["dock"] });
    expect(res.statusCode).toBe(201);
    expect(res.json().mailSent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["nina@acme.test"]);
    expect(sent[0].text).toContain("company code: acme");
    expect(sent[0].text).toContain("&invite=1");

    // Not usable until the person chooses a password.
    const row = (await call(admin, "GET", "/users")).json().users.find((u: { email: string }) => u.email === "nina@acme.test");
    expect(row).toMatchObject({ role: "Operator", active: true, passwordSet: false, siteIds: [ctx.world.siteId], extraModules: ["dock"], hiddenModules: ["returns"] });
    expect((await login(ctx.app, "nina@acme.test")).res.statusCode).toBe(401);

    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: tokenOf(sent[0]), password: "nina picks this herself" } })).statusCode).toBe(200);
    const { res: ok, cookie } = await login(ctx.app, "nina@acme.test", "acme", "nina picks this herself");
    expect(ok.statusCode).toBe(200);
    const me = (await call(cookie, "GET", "/auth/me")).json();
    expect(me).toMatchObject({ role: "Operator", extraModules: ["dock"], hiddenModules: ["returns"], siteIds: [ctx.world.siteId] });
    expect((await call(await as("Admin"), "GET", "/users")).json().users.find((u: { email: string }) => u.email === "nina@acme.test").passwordSet).toBe(true);
  });

  it("refuses a duplicate email, an unknown site and an unknown screen", async () => {
    const admin = await as("Admin");
    expect((await invite(admin, { email: ctx.world.users.Viewer.email })).statusCode).toBe(409);
    expect((await invite(admin, { siteIds: ["00000000-0000-4000-8000-000000000000"] })).statusCode).toBe(422);
    expect((await invite(admin, { siteIds: [] })).statusCode).toBe(400);
    expect((await invite(admin, { hiddenModules: ["nonsense"] })).statusCode).toBe(400);
    expect((await invite(admin, { role: "Owner" })).statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("still creates the account when the email cannot be sent, and says so", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ message: "domain not verified" }) })));
    const res = await invite(await as("Admin"));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ mailSent: false, mailProblem: "domain not verified" });
  });

  it("can send the invitation again, but not twice within a minute", async () => {
    const admin = await as("Admin");
    const id = (await invite(admin)).json().id as string;
    expect((await call(admin, "POST", `/users/${id}/invite`)).statusCode).toBe(429);
    await ctx.db.query("UPDATE password_resets SET created_at = now() - interval '2 minutes' WHERE user_id = $1", [id]);
    expect((await call(admin, "POST", `/users/${id}/invite`)).statusCode).toBe(200);
    expect(sent).toHaveLength(2);
    // The first link no longer works; the new one does.
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: tokenOf(sent[0]), password: "an old link password" } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "POST", url: "/auth/reset", payload: { token: tokenOf(sent[1]), password: "the new link password" } })).statusCode).toBe(200);
  });
});

describe("changing and switching off an account", () => {
  it("changes role, sites and screens, and the person sees it at once", async () => {
    const admin = await as("Admin");
    const id = ctx.world.users.Operator.id;
    const op = await as("Operator");
    expect((await call(op, "GET", "/auth/me")).json().role).toBe("Operator");
    const r = await call(admin, "PATCH", `/users/${id}`, { role: "Supervisor", name: "Olive Operator", hiddenModules: ["labor"], extraModules: ["billing"] });
    expect(r.statusCode).toBe(200);
    expect((await call(op, "GET", "/auth/me")).json()).toMatchObject({ role: "Supervisor", name: "Olive Operator", hiddenModules: ["labor"], extraModules: ["billing"] });
    const audit = (await ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'user.%'")).rows.map((x) => x.action);
    expect(audit).toContain("user.updated");
  });

  it("deactivating signs the person out and blocks sign-in until reactivated", async () => {
    const admin = await as("Admin");
    const viewer = await as("Operator");
    await call(admin, "PATCH", `/users/${ctx.world.users.Operator.id}`, { active: false });
    expect((await call(viewer, "GET", "/auth/me")).statusCode).toBe(401);
    expect((await login(ctx.app, ctx.world.users.Operator.email)).res.statusCode).toBe(401);
    await call(admin, "PATCH", `/users/${ctx.world.users.Operator.id}`, { active: true });
    expect((await login(ctx.app, ctx.world.users.Operator.email)).res.statusCode).toBe(200);
  });

  it("an Admin cannot demote or deactivate themselves, and unknown ids are not found", async () => {
    const admin = await as("Admin");
    const me = ctx.world.users.Admin.id;
    expect((await call(admin, "PATCH", `/users/${me}`, { role: "Manager" })).statusCode).toBe(409);
    expect((await call(admin, "PATCH", `/users/${me}`, { active: false })).statusCode).toBe(409);
    expect((await call(admin, "PATCH", `/users/${me}`, { name: "Renamed Admin" })).statusCode).toBe(200);
    expect((await call(admin, "PATCH", "/users/00000000-0000-4000-8000-000000000000", { name: "x" })).statusCode).toBe(404);
  });

  it("never reaches people of another company", async () => {
    const { seedWorld } = await import("./helpers.js");
    const other = await seedWorld(ctx.db, "other");
    const admin = await as("Admin");
    expect((await call(admin, "PATCH", `/users/${other.users.Viewer.id}`, { active: false })).statusCode).toBe(404);
    expect((await call(admin, "GET", "/users")).json().users.map((u: { email: string }) => u.email).some((e: string) => e.endsWith("@other.test"))).toBe(false);
  });
});
