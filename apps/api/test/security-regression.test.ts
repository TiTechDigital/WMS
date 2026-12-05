import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";

// Guards for properties that must not silently regress. Each one has failed (or could fail) quietly in a real system.
const ctx = useApp();

describe("session cookie", () => {
  it("is HttpOnly and SameSite and holds only an opaque token (its hash is what the database stores)", async () => {
    const r = await login(ctx.app, ctx.world.users.Admin.email);
    const raw = String(r.res.headers["set-cookie"]);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    const token = r.cookie.split("=")[1];
    expect((await ctx.db.query("SELECT 1 FROM sessions WHERE token_hash = $1", [token])).rowCount).toBe(0); // the cookie value is not what is stored
  });
});

describe("responses never carry secrets", () => {
  it("the user list and /auth/me hold no password hash, reset token or MFA secret", async () => {
    const c = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
    for (const url of ["/users", "/auth/me"]) {
      const body = (await ctx.app.inject({ method: "GET", url, headers: { cookie: c } })).body;
      expect(body, url).not.toMatch(/password_hash|passwordHash|\$scrypt|token_hash|secret_enc|inbound_key/i);
    }
  });
  it("the login response carries no token in its body", async () => {
    const r = await login(ctx.app, ctx.world.users.Admin.email);
    expect(r.res.body).not.toMatch(/token/i);
  });
});

describe("browser-facing protections", () => {
  it("answers carry nosniff, no-store and frame denial", async () => {
    const r = await ctx.app.inject({ method: "GET", url: "/auth/me" });
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.headers["x-frame-options"]).toBe("DENY");
  });
  it("a state-changing request from an unknown origin is refused", async () => {
    const r = await ctx.app.inject({ method: "POST", url: "/auth/logout", headers: { origin: "https://evil.example" } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe("bad_origin");
  });
});

describe("no authentication, no data", () => {
  it("every business route refuses an anonymous caller", async () => {
    const urls = ["/users", "/devices", "/sites", `/sites/${ctx.world.siteId}/orders`, `/sites/${ctx.world.siteId}/locations`, "/reports/reconcile", "/device-policy", "/diagnostics/client-ip", "/diagnostics/audit-integrity", "/auth/mfa"];
    for (const url of urls) expect((await ctx.app.inject({ method: "GET", url })).statusCode, url).toBe(401);
  });
  it("a forged or expired session cookie is refused", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/users", headers: { cookie: "wms_session=AAAA" } })).statusCode).toBe(401);
  });
});

describe("least privilege", () => {
  it("an Operator cannot reach administration", async () => {
    const c = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
    for (const [m, url] of [["GET", "/users"], ["GET", "/diagnostics/audit-integrity"], ["GET", "/diagnostics/client-ip"], ["PUT", "/device-policy"]] as const) {
      expect((await ctx.app.inject({ method: m, url, headers: { cookie: c }, payload: m === "PUT" ? {} : undefined })).statusCode, url).toBe(403);
    }
  });
});
