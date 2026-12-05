import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { createSecretBox } from "../src/auth/secret-box.js";
import { base32Decode, base32Encode, hotp, totp, verifyTotp } from "../src/auth/totp.js";
import { login, PASSWORD, resetDb, seedWorld, type World, runtimeDb } from "./helpers.js";

describe("TOTP (RFC 4226 / 6238)", () => {
  const key = Buffer.from("12345678901234567890");
  it("matches the RFC 4226 test vectors", () => {
    const want = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    want.forEach((w, i) => expect(hotp(key, i)).toBe(w));
  });
  it("matches the RFC 6238 SHA-1 vector at T=59 (six digits of 94287082)", () => {
    expect(totp(base32Encode(key), 59_000)).toBe("287082");
  });
  it("round-trips base32", () => expect(base32Decode(base32Encode(key)).equals(key)).toBe(true));
  it("accepts one step of drift, refuses further, and refuses a step it already accepted", () => {
    const s = base32Encode(key), t = 1_700_000_000_000;
    expect(verifyTotp(s, totp(s, t), t, 0)).not.toBeNull();
    expect(verifyTotp(s, totp(s, t - 30_000), t, 0)).not.toBeNull();
    expect(verifyTotp(s, totp(s, t - 90_000), t, 0)).toBeNull();
    const step = verifyTotp(s, totp(s, t), t, 0)!;
    expect(verifyTotp(s, totp(s, t), t, step)).toBeNull();
    expect(verifyTotp(s, "12345", t, 0)).toBeNull();
    expect(verifyTotp(s, "abcdef", t, 0)).toBeNull();
  });
});

describe("secret box", () => {
  const k1 = "a".repeat(64), k2 = "b".repeat(64);
  it("encrypts, never stores the plaintext, and detects tampering", () => {
    const box = createSecretBox(k1)!;
    const c = box.encrypt("JBSWY3DPEHPK3PXP");
    expect(c).not.toContain("JBSWY3DPEHPK3PXP");
    expect(box.decrypt(c)).toBe("JBSWY3DPEHPK3PXP");
    expect(box.encrypt("x")).not.toBe(box.encrypt("x"));
    const parts = c.split("."); parts[4] = Buffer.from("tampered").toString("base64url");
    expect(() => box.decrypt(parts.join("."))).toThrow();
  });
  it("reads old rows after key rotation, and fails with an unrelated key", () => {
    const old = createSecretBox(k1)!.encrypt("seed");
    expect(createSecretBox(k2, k1)!.decrypt(old)).toBe("seed");
    expect(() => createSecretBox(k2)!.decrypt(old)).toThrow();
    expect(createSecretBox(undefined)).toBeNull();
    expect(() => createSecretBox("short")).toThrow();
  });
});

describe("MFA for Admins", () => {
  let db: Db, app: FastifyInstance, world: World;
  let clock = 1_700_000_000_000;
  const box = createSecretBox("c".repeat(64))!;
  beforeAll(async () => { db = createPool(); config.mfaEnabled = true; app = buildApp(runtimeDb(), { mfa: { secretBox: box, now: () => clock } }); await app.ready(); });
  beforeEach(async () => { await resetDb(db); world = await seedWorld(db); clock += 3_600_000; });
  afterAll(async () => { config.mfaEnabled = false; await app.close(); await db.end(); });

  type M = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  const call = (method: M, url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
  const adminCookie = async () => (await login(app, world.users.Admin.email)).cookie;
  async function enrol(cookie: string) {
    const start = (await call("POST", "/auth/mfa/enroll", cookie)).json();
    const confirm = await call("POST", "/auth/mfa/confirm", cookie, { code: totp(start.secret, clock) });
    return { secret: start.secret as string, recovery: confirm.json().recoveryCodes as string[], confirm };
  }

  it("is inert when the flag is off", async () => {
    config.mfaEnabled = false;
    try {
      const c = await adminCookie();
      expect((await call("POST", "/auth/mfa/enroll", c)).statusCode).toBe(404);
      expect((await call("GET", "/users", c)).statusCode).toBe(200);
    } finally { config.mfaEnabled = true; }
  });

  it("enrolment stores an encrypted secret and returns single-use hashed recovery codes", async () => {
    const c = await adminCookie();
    const { secret, recovery, confirm } = await enrol(c);
    expect(confirm.statusCode).toBe(200);
    expect(recovery).toHaveLength(10);
    const row = (await db.query("SELECT secret_enc FROM user_mfa")).rows[0];
    expect(row.secret_enc).not.toContain(secret);
    const hashes = (await db.query("SELECT code_hash FROM mfa_recovery_codes")).rows.map((r) => r.code_hash);
    for (const r of recovery) expect(hashes).not.toContain(r);
    expect(hashes).toHaveLength(10);
    expect((await call("POST", "/auth/mfa/enroll", c)).statusCode).toBe(409);
  });

  it("a wrong confirmation code does not enable it", async () => {
    const c = await adminCookie();
    await call("POST", "/auth/mfa/enroll", c);
    expect((await call("POST", "/auth/mfa/confirm", c, { code: "000000" })).statusCode).toBe(401);
    expect((await db.query("SELECT enabled_at FROM user_mfa")).rows[0].enabled_at).toBeNull();
  });

  it("only Admins can enrol", async () => {
    const c = (await login(app, world.users.Operator.email)).cookie;
    expect((await call("POST", "/auth/mfa/enroll", c)).statusCode).toBe(403);
  });

  it("after enrolment, a new sign-in is limited to /auth/* until a code is given", async () => {
    const { secret } = await enrol(await adminCookie());
    const r = await login(app, world.users.Admin.email);
    expect(r.res.json().mfaRequired).toBe(true);
    expect((await call("GET", "/users", r.cookie)).json().error).toBe("mfa_required");
    expect((await call("GET", "/auth/me", r.cookie)).statusCode).toBe(200);
    clock += 30_000; // the enrolment code's step is spent
    expect((await call("POST", "/auth/mfa/verify", r.cookie, { code: "123456" })).statusCode).toBe(401);
    expect((await call("POST", "/auth/mfa/verify", r.cookie, { code: totp(secret, clock) })).statusCode).toBe(200);
    expect((await call("GET", "/users", r.cookie)).statusCode).toBe(200);
  });

  it("a code works once (replay refused), even for another session", async () => {
    const { secret } = await enrol(await adminCookie());
    clock += 30_000;
    const a = (await login(app, world.users.Admin.email)).cookie, b = (await login(app, world.users.Admin.email)).cookie;
    const code = totp(secret, clock);
    expect((await call("POST", "/auth/mfa/verify", a, { code })).statusCode).toBe(200);
    expect((await call("POST", "/auth/mfa/verify", b, { code })).statusCode).toBe(401);
    expect((await call("GET", "/users", b)).statusCode).toBe(403);
  });

  it("five wrong codes lock the second step, even against a correct code", async () => {
    const { secret } = await enrol(await adminCookie());
    clock += 30_000;
    const c = (await login(app, world.users.Admin.email)).cookie;
    for (let i = 0; i < 5; i++) expect((await call("POST", "/auth/mfa/verify", c, { code: "000000" })).statusCode).toBe(401);
    const locked = await call("POST", "/auth/mfa/verify", c, { code: totp(secret, clock) });
    expect(locked.statusCode).toBe(429);
    expect((await db.query("SELECT 1 FROM audit_log WHERE action = 'mfa.failed'")).rowCount).toBe(5);
  });

  it("a recovery code signs in once and is then spent", async () => {
    const { recovery } = await enrol(await adminCookie());
    const a = (await login(app, world.users.Admin.email)).cookie, b = (await login(app, world.users.Admin.email)).cookie;
    expect((await call("POST", "/auth/mfa/verify", a, { code: recovery[0].toLowerCase() })).statusCode).toBe(200);
    expect((await call("POST", "/auth/mfa/verify", b, { code: recovery[0] })).statusCode).toBe(401);
    expect((await call("GET", "/auth/mfa", a)).json().recoveryCodesLeft).toBe(9);
  });

  it("sensitive actions need a fresh code, then work", async () => {
    const { secret } = await enrol(await adminCookie());
    clock += 30_000;
    const c = (await login(app, world.users.Admin.email)).cookie;
    await call("POST", "/auth/mfa/verify", c, { code: totp(secret, clock) });
    const body = { email: "new@acme.test", name: "New", role: "Viewer", siteIds: [world.siteId] };
    expect((await call("POST", "/users", c, body)).statusCode).not.toBe(403);
    await db.query("UPDATE sessions SET mfa_verified_at = now() - interval '16 minutes' WHERE mfa_verified_at IS NOT NULL"); // beyond the step-up window
    clock += 30_000;
    const stale = await call("POST", "/users", c, { ...body, email: "new2@acme.test" });
    expect(stale.statusCode).toBe(403);
    expect(stale.json().error).toBe("mfa_step_up_required");
    expect((await call("PUT", "/device-policy", c, { operatorsNeedDevice: false })).json().error).toBe("mfa_step_up_required");
    expect((await call("PUT", "/ai/settings", c, {})).json().error).toBe("mfa_step_up_required");
    expect((await call("POST", "/devices", c, { kind: "handheld", name: "H" })).json().error).toBe("mfa_step_up_required");
    expect((await call("GET", "/users", c)).statusCode).toBe(200); // reading is not gated
    await call("POST", "/auth/mfa/verify", c, { code: totp(secret, clock) });
    expect((await call("POST", "/users", c, { ...body, email: "new3@acme.test" })).statusCode).not.toBe(403);
  });

  it("an Admin without MFA is not blocked from sensitive actions (compatibility)", async () => {
    const c = await adminCookie();
    expect((await call("POST", "/users", c, { email: "x@acme.test", name: "X", role: "Viewer", siteIds: [world.siteId] })).statusCode).not.toBe(403);
  });

  it("the company can require MFA for Admins, and an Admin who has not enrolled cannot turn it on", async () => {
    const c = await adminCookie();
    expect((await call("PUT", "/auth/mfa/policy", c, { requiredForAdmins: true })).statusCode).toBe(409);
    const { secret } = await enrol(c);
    clock += 30_000;
    expect((await call("PUT", "/auth/mfa/policy", c, { requiredForAdmins: true })).statusCode).toBe(200);
    // A second Admin with no MFA can only reach /auth/*.
    await db.query("INSERT INTO users(tenant_id, email, name, role, password_hash) SELECT tenant_id, 'admin2@acme.test', 'Admin 2', 'Admin', password_hash FROM users WHERE role = 'Admin' LIMIT 1");
    const c2 = (await login(app, "admin2@acme.test")).cookie;
    expect((await call("GET", "/users", c2)).json().error).toBe("mfa_required");
    expect((await call("POST", "/auth/mfa/enroll", c2)).statusCode).toBe(200);
    void secret;
  });

  it("an Admin reset removes someone's MFA, ends their sessions, and is audited", async () => {
    const victim = world.users.Admin;
    await db.query("INSERT INTO users(tenant_id, email, name, role, password_hash) SELECT tenant_id, 'admin2@acme.test', 'Admin 2', 'Admin', password_hash FROM users WHERE id = $1", [victim.id]);
    const v = (await login(app, "admin2@acme.test")).cookie;
    const { secret: vs } = await enrol(v);
    const other = (await db.query("SELECT id FROM users WHERE email = 'admin2@acme.test'")).rows[0].id;
    const { secret } = await enrol(await adminCookie());
    clock += 30_000;
    const c = (await login(app, world.users.Admin.email)).cookie;
    await call("POST", "/auth/mfa/verify", c, { code: totp(secret, clock) });
    expect((await call("POST", `/users/${victim.id}/mfa-reset`, c)).statusCode).toBe(422); // not for yourself
    expect((await call("POST", `/users/${other}/mfa-reset`, c)).json()).toMatchObject({ ok: true, hadMfa: true });
    expect((await db.query("SELECT 1 FROM user_mfa WHERE user_id = $1", [other])).rowCount).toBe(0);
    expect((await call("GET", "/auth/me", v)).statusCode).toBe(401);
    const a = (await db.query("SELECT user_id, entity FROM audit_log WHERE action = 'mfa.reset_by_admin'")).rows[0];
    expect(a).toMatchObject({ user_id: victim.id, entity: other });
    void vs;
  });

  it("removing MFA needs a current code", async () => {
    const { secret } = await enrol(await adminCookie());
    clock += 30_000;
    const c = (await login(app, world.users.Admin.email)).cookie;
    await call("POST", "/auth/mfa/verify", c, { code: totp(secret, clock) });
    expect((await call("POST", "/auth/mfa/disable", c, { code: "000000" })).statusCode).toBe(401);
    clock += 30_000;
    expect((await call("POST", "/auth/mfa/disable", c, { code: totp(secret, clock) })).statusCode).toBe(200);
    expect((await db.query("SELECT 1 FROM user_mfa")).rowCount).toBe(0);
  });

  it("does not touch handheld or print-agent authentication", async () => {
    const admin = await adminCookie();
    expect((await call("POST", "/devices", admin, { kind: "agent", name: "A" })).statusCode).toBe(201);
    void PASSWORD;
  });
});
