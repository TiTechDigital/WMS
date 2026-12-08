import type { FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db.js";
import { withTx } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { HttpError, notFound } from "../errors.js";
import { requireAuth, requirePermission, requireStepUp } from "../plugins/auth.js";
import { markSessionMfa, deleteUserSessions } from "../auth/sessions.js";
import { createSecretBox, type SecretBox } from "../auth/secret-box.js";
import { newSecret, otpauthUri, verifyTotp } from "../auth/totp.js";

const MAX_FAILS = 5, LOCK_MINUTES = 5, RECOVERY_CODES = 10;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const normaliseRecovery = (s: string) => s.replace(/[\s-]/g, "").toUpperCase();
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newRecoveryCode() {
  const b = randomBytes(10);
  const c = Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join("");
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

export interface MfaOptions { secretBox?: SecretBox | null; now?: () => number }

export function mfaRoutes(app: FastifyInstance, db: Db, opts: MfaOptions = {}) {
  const box = opts.secretBox === undefined ? createSecretBox(process.env.MFA_ENCRYPTION_KEY, process.env.MFA_ENCRYPTION_KEY_PREVIOUS) : opts.secretBox;
  const now = opts.now ?? Date.now;
  const available = () => config.mfaEnabled && !!box;
  const need = () => { if (!available()) throw new HttpError(404, "mfa_unavailable", "Two-step sign-in is not switched on for this service."); return box!; };

  /** Throttles guesses per person (not per address): five wrong tries lock the second step for five minutes. */
  async function guard(userId: string) {
    const r = (await db.query("SELECT locked_until FROM user_mfa WHERE user_id = $1", [userId])).rows[0];
    if (r?.locked_until && new Date(r.locked_until) > new Date(now())) throw new HttpError(429, "mfa_locked", "Too many wrong codes. Try again in a few minutes.");
  }
  async function fail(u: { id: string; tenantId: string }, how: string) {
    const r = (await db.query(
      `UPDATE user_mfa SET failed_count = failed_count + 1, locked_until = CASE WHEN failed_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END WHERE user_id = $1 RETURNING failed_count, locked_until`,
      [u.id, MAX_FAILS, LOCK_MINUTES])).rows[0];
    if (r?.locked_until && r.failed_count >= MAX_FAILS) await db.query("UPDATE user_mfa SET failed_count = 0 WHERE user_id = $1", [u.id]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.failed", entity: how });
    throw new HttpError(401, "mfa_invalid", "That code is not right.");
  }
  /** A correct authenticator code, once: the step is recorded atomically, so the same code cannot be used twice (even concurrently). */
  async function acceptCode(userId: string, code: string): Promise<boolean> {
    const row = (await db.query("SELECT secret_enc, last_counter FROM user_mfa WHERE user_id = $1", [userId])).rows[0];
    if (!row) return false;
    const step = verifyTotp(need().decrypt(row.secret_enc), code, now(), Number(row.last_counter));
    if (step === null) return false;
    const r = await db.query("UPDATE user_mfa SET last_counter = $2, failed_count = 0, locked_until = NULL WHERE user_id = $1 AND last_counter < $2", [userId, step]);
    return !!r.rowCount;
  }
  async function acceptRecovery(userId: string, code: string): Promise<boolean> {
    const r = await db.query("UPDATE mfa_recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL", [userId, sha(normaliseRecovery(code))]);
    if (r.rowCount) await db.query("UPDATE user_mfa SET failed_count = 0, locked_until = NULL WHERE user_id = $1", [userId]);
    return !!r.rowCount;
  }
  async function issueRecoveryCodes(tx: Pick<Db, "query">, userId: string) {
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    await tx.query("DELETE FROM mfa_recovery_codes WHERE user_id = $1", [userId]);
    for (const c of codes) await tx.query("INSERT INTO mfa_recovery_codes(user_id, code_hash) VALUES ($1,$2)", [userId, sha(normaliseRecovery(c))]);
    return codes; // shown once; only hashes are kept
  }
  const Code = z.object({ code: z.string().trim().min(6).max(20) });

  app.get("/auth/mfa", async (req) => {
    const u = requireAuth(req);
    const left = u.mfaEnabled ? Number((await db.query("SELECT count(*) AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL", [u.id])).rows[0].n) : 0;
    return { available: available(), eligible: u.role === "Admin", enabled: u.mfaEnabled, verified: !!u.mfaVerifiedAt, requiredForAdmins: u.mfaRequiredForAdmins, recoveryCodesLeft: left };
  });

  /** Starts enrolment: a new secret is generated and kept (encrypted) but does nothing until a code from the app confirms it. */
  app.post("/auth/mfa/enroll", async (req) => {
    const u = requireAuth(req);
    const b = need();
    if (u.role !== "Admin") throw new HttpError(403, "forbidden", "Two-step sign-in is for Admins.");
    if (u.mfaEnabled) throw new HttpError(409, "mfa_already_enabled", "Two-step sign-in is already on. Remove it first to set it up again.");
    const secret = newSecret();
    await db.query(
      `INSERT INTO user_mfa(user_id, secret_enc) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, last_counter = 0, failed_count = 0, locked_until = NULL WHERE user_mfa.enabled_at IS NULL`,
      [u.id, b.encrypt(secret)]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.enrol.started" });
    return { secret, otpauthUri: otpauthUri(u.email, "Stokka", secret) };
  });

  app.post("/auth/mfa/confirm", async (req) => {
    const u = requireAuth(req);
    need();
    const { code } = Code.parse(req.body);
    if (u.mfaEnabled) throw new HttpError(409, "mfa_already_enabled", "Two-step sign-in is already on.");
    if (!(await db.query("SELECT 1 FROM user_mfa WHERE user_id = $1", [u.id])).rowCount) throw new HttpError(409, "mfa_not_started", "Start the setup first.");
    await guard(u.id);
    if (!(await acceptCode(u.id, code))) await fail(u, "confirm");
    const codes = await withTx(db, async (tx) => {
      await tx.query("UPDATE user_mfa SET enabled_at = now() WHERE user_id = $1", [u.id]);
      return issueRecoveryCodes(tx, u.id);
    });
    await markSessionMfa(db, u.sessionId);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.enabled" });
    return { ok: true, recoveryCodes: codes };
  });

  /** The second step of signing in, and the re-check before a sensitive action. Takes an authenticator code or a recovery code. */
  app.post("/auth/mfa/verify", async (req) => {
    const u = requireAuth(req);
    need();
    if (!u.mfaEnabled) throw new HttpError(409, "mfa_not_enabled", "Two-step sign-in is not set up for this account.");
    const b = z.object({ code: z.string().trim().min(6).max(20) }).parse(req.body);
    const isTotp = /^\d{6}$/.test(b.code);
    if (isTotp) {
      // The usual case (an authenticator code) in one transaction: the lock check, the code check, the one-time claim of its step, the session mark
      // and the audit line. A wrong code is recorded by fail() afterwards, exactly as before.
      const outcome = await withTx(db, async (tx) => {
        const row = (await tx.query("SELECT secret_enc, last_counter, locked_until FROM user_mfa WHERE user_id = $1", [u.id])).rows[0];
        if (row?.locked_until && new Date(row.locked_until) > new Date(now())) return "locked";
        const step = row ? verifyTotp(need().decrypt(row.secret_enc), b.code, now(), Number(row.last_counter)) : null;
        if (step === null) return "wrong";
        const claimed = await tx.query("UPDATE user_mfa SET last_counter = $2, failed_count = 0, locked_until = NULL WHERE user_id = $1 AND last_counter < $2", [u.id, step]);
        if (!claimed.rowCount) return "wrong";
        await markSessionMfa(tx, u.sessionId);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "mfa.verified" });
        return "ok";
      });
      if (outcome === "locked") throw new HttpError(429, "mfa_locked", "Too many wrong codes. Try again in a few minutes.");
      if (outcome === "wrong") await fail(u, "totp");
      return { ok: true };
    }
    await guard(u.id);
    if (!(await acceptRecovery(u.id, b.code))) await fail(u, "recovery");
    await markSessionMfa(db, u.sessionId);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.recovery_used" });
    return { ok: true };
  });

  app.post("/auth/mfa/disable", async (req) => {
    const u = requireAuth(req);
    need();
    const { code } = Code.parse(req.body);
    if (!u.mfaEnabled) throw new HttpError(409, "mfa_not_enabled", "Two-step sign-in is not on.");
    await guard(u.id);
    if (!(/^\d{6}$/.test(code) ? await acceptCode(u.id, code) : await acceptRecovery(u.id, code))) await fail(u, "disable");
    await db.query("DELETE FROM user_mfa WHERE user_id = $1", [u.id]); // recovery codes go with it (cascade)
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.disabled" });
    return { ok: true };
  });

  app.post("/auth/mfa/recovery-codes", async (req) => {
    const u = requireAuth(req);
    need();
    const { code } = Code.parse(req.body);
    if (!u.mfaEnabled) throw new HttpError(409, "mfa_not_enabled", "Two-step sign-in is not on.");
    await guard(u.id);
    if (!/^\d{6}$/.test(code) || !(await acceptCode(u.id, code))) await fail(u, "recovery_regenerate");
    const codes = await withTx(db, (tx) => issueRecoveryCodes(tx, u.id));
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.recovery_regenerated" });
    return { recoveryCodes: codes };
  });

  /** Company setting: every Admin must enrol. Refused for an Admin who has not enrolled themselves, so nobody locks themselves out. */
  app.put("/auth/mfa/policy", async (req) => {
    const u = requirePermission(req, "settings.edit");
    need();
    requireStepUp(req);
    const b = z.object({ requiredForAdmins: z.boolean() }).parse(req.body);
    if (b.requiredForAdmins && !u.mfaEnabled) throw new HttpError(409, "mfa_enrol_first", "Set up two-step sign-in for yourself before requiring it.");
    await db.query("UPDATE tenants SET mfa_required_for_admins = $2 WHERE id = $1", [u.tenantId, b.requiredForAdmins]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.policy", details: b });
    return { ok: true };
  });

  /** An Admin removes someone's second factor (lost phone). Needs the Admin's own fresh second factor; ends the person's sessions; always audited. */
  app.post("/users/:id/mfa-reset", async (req) => {
    const u = requirePermission(req, "users.manage");
    need();
    requireStepUp(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    if (id === u.id) throw new HttpError(422, "mfa_reset_self", "Use Remove two-step sign-in for your own account.");
    const t = (await db.query("SELECT id, email FROM users WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!t) throw notFound("User");
    const r = await db.query("DELETE FROM user_mfa WHERE user_id = $1", [id]);
    await deleteUserSessions(db, id);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mfa.reset_by_admin", entity: id, details: { email: t.email, hadMfa: !!r.rowCount } });
    return { ok: true, hadMfa: !!r.rowCount };
  });
}
