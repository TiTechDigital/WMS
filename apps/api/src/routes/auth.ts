import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { DUMMY_HASH, verifyPassword } from "../auth/password.js";
import { createSession, deleteSession } from "../auth/sessions.js";
import { deviceCredentialsValid } from "../plugins/auth.js";
import { createLoginDelay } from "../login-delay.js";
import { HttpError } from "../errors.js";
import { createHash, randomBytes } from "node:crypto";
import { localeOf } from "../i18n.js";
import { sendMail, passwordResetMail, TEST_MAIL, mailText } from "../services/mail.js";
import { hashPassword, MIN_PASSWORD_LENGTH } from "../auth/password.js";
import { runAsTenant, withTx } from "../db.js";
import { requireAuth } from "../plugins/auth.js";

const Login = z.object({ tenant: z.string().min(1).max(60), email: z.string().email().max(200), password: z.string().min(1).max(200) });
// One answer for every failed sign-in (unknown account, wrong password, switched-off account, paused account): nothing here tells which accounts exist.
const INVALID = new HttpError(401, "invalid_credentials", "Wrong email or password. After several wrong attempts, sign-in pauses for a few minutes.");
const delay = createLoginDelay(config.loginDelayBaseMs);

export function authRoutes(app: FastifyInstance, db: Db) {
  app.post("/auth/login", async (req, reply) => {
    const body = Login.parse(req.body);
    const email = body.email.toLowerCase();
    const { rows } = await db.query("SELECT * FROM auth_login_user($1, $2)", [body.tenant.toLowerCase(), email]);
    const u = rows[0];
    const paused = !!u?.locked_until && new Date(u.locked_until) > new Date();
    // Always do the same amount of work, whether or not the account exists or is paused.
    const ok = await verifyPassword(body.password, u?.password_hash ?? (await DUMMY_HASH));
    const key = `${body.tenant.toLowerCase()}:${email}`;
    if (paused || !u || !u.active || !ok) {
      if (u && !paused) await runAsTenant(u.tenant_id, async () => {
        const fails = u.failed_logins + 1;
        const lock = fails >= config.maxFailedLogins ? new Date(Date.now() + config.lockMinutes * 60_000) : null;
        await db.query("UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1", [u.id, lock ? 0 : fails, lock]);
        await audit(db, { tenantId: u.tenant_id, userId: u.id, action: lock ? "login.locked" : "login.failed", entity: email });
      });
      else if (u && paused) await runAsTenant(u.tenant_id, () => audit(db, { tenantId: u.tenant_id, userId: u.id, action: "login.blocked", entity: email }));
      const wait = delay.failure(key);
      if (wait) await new Promise((r) => setTimeout(r, wait));
      throw INVALID;
    }
    delay.success(key);
    return runAsTenant(u.tenant_id, async () => {
    // Signing in from an enrolled handheld binds the session to it. Credentials that do not check out are refused, not ignored.
    const devId = req.headers["x-device-id"], devKey = req.headers["x-device-token"];
    let deviceId: string | null = null;
    if (typeof devId === "string" && typeof devKey === "string" && devId) {
      if (!(await deviceCredentialsValid(db, devId, devKey, u.tenant_id))) throw new HttpError(403, "device_locked", "This device is switched off or no longer enrolled. Ask an Admin.");
      deviceId = devId;
    }
    // One transaction for everything a successful sign-in writes: the database is a network hop away, so separate statements add up.
    const { token, expiresAt, mfaOn } = await withTx(db, async (tx) => {
      const r = await tx.query(
        "WITH r AS (UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1 RETURNING 1) SELECT EXISTS (SELECT 1 FROM user_mfa WHERE user_id = $1 AND enabled_at IS NOT NULL) AS mfa FROM r", [u.id]);
      const session = await createSession(tx, u.id, req.headers["user-agent"], deviceId);
      await audit(tx, { tenantId: u.tenant_id, userId: u.id, action: "login.ok", entity: email });
      return { ...session, mfaOn: config.mfaEnabled && !!r.rows[0]?.mfa };
    });
    reply.setCookie(config.cookieName, token, { httpOnly: true, sameSite: "lax", secure: config.secureCookies, path: "/", expires: expiresAt });
    return { ok: true, mfaRequired: mfaOn }; // the session exists but is limited to /auth/* until the code is given
  });
  });

  app.post("/auth/logout", async (req, reply) => {
    const token = req.cookies[config.cookieName];
    if (token) await deleteSession(db, token);
    if (req.auth) await audit(db, { tenantId: req.auth.tenantId, userId: req.auth.id, action: "logout" });
    reply.clearCookie(config.cookieName, { path: "/" });
    return { ok: true };
  });


  /* Forgotten password. The answer is always the same, so the form cannot be used to find out which emails have an account. */
  const Forgot = z.object({ tenant: z.string().min(1).max(60), email: z.string().email().max(200) });
  app.post("/auth/forgot", async (req) => {
    const body = Forgot.parse(req.body);
    const { rows } = await db.query("SELECT * FROM auth_login_user($1, $2)", [body.tenant.toLowerCase(), body.email.toLowerCase()]);
    const u = rows[0]?.active ? rows[0] : undefined;
    if (u) await runAsTenant(u.tenant_id, async () => {
      // At most one email a minute per account, so the form cannot be used to flood an inbox.
      const recent = await db.query("SELECT 1 FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 minute'", [u.id]);
      if (!recent.rowCount) {
        const token = randomBytes(32).toString("hex");
        await withTx(db, async (tx) => {
          await tx.query("DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL", [u.id]);
          await tx.query("INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1,$2, now() + make_interval(mins => $3))", [u.id, createHash("sha256").update(token).digest("hex"), config.resetTtlMinutes]);
        });
        const link = `${config.appUrl}/reset-password?token=${token}`;
        const result = await sendMail({ to: u.email, ...passwordResetMail({ name: u.name, link, minutes: config.resetTtlMinutes, locale: localeOf(req) }) }, req.log);
        await audit(db, { tenantId: u.tenant_id, userId: u.id, action: result.sent ? "password.reset_requested" : "password.reset_mail_failed", entity: u.email });
      }
    });
    return { ok: true };
  });

  const Reset = z.object({ token: z.string().min(32).max(200), password: z.string().min(MIN_PASSWORD_LENGTH).max(200) });
  app.post("/auth/reset", async (req) => {
    const body = Reset.parse(req.body);
    const hash = createHash("sha256").update(body.token).digest("hex");
    const newHash = await hashPassword(body.password);
    const owner = (await db.query("SELECT * FROM auth_reset_user($1)", [hash])).rows[0];
    if (!owner) throw new HttpError(400, "invalid_token", "This link is invalid or has expired. Ask for a new one.");
    await runAsTenant(owner.tenant_id, () => withTx(db, async (tx) => {
      // Claim the token first: only one request can ever use it.
      const claimed = await tx.query(
        `UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [hash]);
      const uid = claimed.rows[0]?.user_id as string | undefined;
      if (!uid) throw new HttpError(400, "invalid_token", "This link is invalid or has expired. Ask for a new one.");
      const user = (await tx.query("UPDATE users SET password_hash = $2, password_set = true, failed_logins = 0, locked_until = NULL WHERE id = $1 RETURNING tenant_id, email", [uid, newHash])).rows[0];
      await tx.query("DELETE FROM sessions WHERE user_id = $1", [uid]);
      await audit(tx, { tenantId: user.tenant_id, userId: uid, action: "password.reset", entity: user.email });
    }));
    return { ok: true };
  });

  /** Admin only: sends a message to the signed-in user, to check that email works end to end. */
  app.post("/admin/test-email", async (req) => {
    const u = requireAuth(req);
    if (u.role !== "Admin") throw new HttpError(403, "forbidden", "This needs the Admin role.");
    const r = await sendMail({ to: u.email, subject: mailText(TEST_MAIL.subject, localeOf(req)), text: mailText(TEST_MAIL.text, localeOf(req)) }, req.log);
    if (!r.sent) throw new HttpError(502, "mail_failed", `The email could not be sent: ${r.reason ?? "unknown reason"}`);
    return { ok: true, id: r.id };
  });

  app.get("/auth/me", async (req) => {
    const u = requireAuth(req);
    return { id: u.id, tenantId: u.tenantId, name: u.name, email: u.email, role: u.role, siteIds: u.siteIds, extraModules: u.extraModules, hiddenModules: u.hiddenModules, portalCustomer: u.portalCustomer, mfaRequired: config.mfaEnabled && u.mfaEnabled && !u.mfaVerifiedAt };
  });
}
