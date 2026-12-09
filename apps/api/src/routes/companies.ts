import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { runAsTenant, withTx, type Db } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { DUMMY_HASH, verifyPassword } from "../auth/password.js";
import { createSession, deleteSession } from "../auth/sessions.js";
import { createSecretBox } from "../auth/secret-box.js";
import { verifyTotp } from "../auth/totp.js";
import { HttpError } from "../errors.js";
import { requireAuth, requireStepUp } from "../plugins/auth.js";

const INVALID = new HttpError(401, "invalid_credentials", "Wrong email or password. After several wrong attempts, sign-in pauses for a few minutes.");
const Link = z.object({ tenant: z.string().min(1).max(60), email: z.string().email().max(200), password: z.string().min(1).max(200), code: z.string().trim().min(6).max(12).optional() });

/**
 * One login for several companies. Each company still owns its own accounts; a person links theirs after proving the password
 * (and the second step, where it is on) of each. After that the app can switch between them without asking again.
 */
export function companyRoutes(app: FastifyInstance, db: Db) {
  const box = createSecretBox(process.env.MFA_ENCRYPTION_KEY, process.env.MFA_ENCRYPTION_KEY_PREVIOUS);

  const accountsOf = async (userId: string) => (await db.query("SELECT * FROM linked_accounts($1)", [userId])).rows;
  const shape = (a: Record<string, unknown>, me: string) => ({ userId: a.user_id, tenantId: a.tenant_id, slug: a.slug, company: a.company, email: a.email, name: a.name, role: a.role, current: a.user_id === me });

  app.get("/auth/companies", async (req) => {
    const u = requireAuth(req);
    const rows = (await accountsOf(u.id)).filter((a) => a.active && !a.portal_customer);
    if (!rows.some((a) => a.user_id === u.id)) {
      const t = (await db.query("SELECT slug, name FROM tenants WHERE id = $1", [u.tenantId])).rows[0];
      return { companies: [{ userId: u.id, tenantId: u.tenantId, slug: t?.slug ?? "", company: t?.name ?? "", email: u.email, name: u.name, role: u.role, current: true }] };
    }
    return { companies: rows.map((a) => shape(a, u.id)) };
  });

  app.post("/auth/companies/link", async (req) => {
    const u = requireAuth(req);
    if (u.portalCustomer) throw new HttpError(403, "forbidden", "A customer-portal login cannot be linked.");
    requireStepUp(req);
    const b = Link.parse(req.body);
    const email = b.email.toLowerCase();
    const target = (await db.query("SELECT * FROM auth_login_user($1, $2)", [b.tenant.toLowerCase(), email])).rows[0];
    const paused = !!target?.locked_until && new Date(target.locked_until) > new Date();
    const ok = await verifyPassword(b.password, target?.password_hash ?? (await DUMMY_HASH));
    const failed = async () => {
      if (target && !paused) await runAsTenant(target.tenant_id, async () => {
        const fails = target.failed_logins + 1;
        const lock = fails >= config.maxFailedLogins ? new Date(Date.now() + config.lockMinutes * 60_000) : null;
        await db.query("UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1", [target.id, lock ? 0 : fails, lock]);
        await audit(db, { tenantId: target.tenant_id, userId: target.id, action: lock ? "login.locked" : "login.failed", entity: "link" });
      });
      throw INVALID;
    };
    if (paused || !target || !target.active || !ok) return failed();
    if (target.tenant_id === u.tenantId) throw new HttpError(422, "same_company", "That account is in the company you are already signed in to.");
    const extra = await runAsTenant(target.tenant_id, async () => ({
      portal: (await db.query("SELECT portal_customer FROM users WHERE id = $1", [target.id])).rows[0]?.portal_customer as string | null,
      mfa: (await db.query("SELECT secret_enc, last_counter FROM user_mfa WHERE user_id = $1 AND enabled_at IS NOT NULL", [target.id])).rows[0] as { secret_enc: string; last_counter: string } | undefined,
    }));
    if (extra.portal) throw new HttpError(422, "portal_account", "That is a customer-portal login; it cannot be linked.");
    if (config.mfaEnabled && extra.mfa) {
      if (!b.code) throw new HttpError(401, "mfa_code_needed", "Enter the code from the authenticator app of that account.");
      const step = box ? verifyTotp(box.decrypt(extra.mfa.secret_enc), b.code, Date.now(), Number(extra.mfa.last_counter)) : null;
      const used = step === null ? null : await runAsTenant(target.tenant_id, () => db.query("UPDATE user_mfa SET last_counter = $2 WHERE user_id = $1 AND last_counter < $2", [target.id, step]));
      if (!used?.rowCount) return failed();
    }
    try {
      await db.query("SELECT link_accounts($1, $2)", [u.id, target.id]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new HttpError(409, "already_linked_company", "You already have another account linked in that company.");
      throw e;
    }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "company.linked", entity: b.tenant.toLowerCase() });
    await runAsTenant(target.tenant_id, () => audit(db, { tenantId: target.tenant_id, userId: target.id, action: "company.linked", entity: u.email }));
    return { companies: (await accountsOf(u.id)).filter((a) => a.active && !a.portal_customer).map((a) => shape(a, u.id)) };
  });

  /** Removes one account from the group. Any of the person's accounts may be removed from any of the others. */
  app.post("/auth/companies/:userId/unlink", async (req) => {
    const u = requireAuth(req);
    const { userId } = z.object({ userId: z.string().uuid() }).parse(req.params);
    const group = await accountsOf(u.id);
    const target = group.find((a) => a.user_id === userId);
    if (!target) throw new HttpError(404, "not_found", "That account is not linked to yours.");
    await db.query("SELECT unlink_account($1)", [userId]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "company.unlinked", entity: String(target.slug) });
    return { ok: true };
  });

  /** Opens a session in a linked company and closes this one. The second step of the new account is never skipped. */
  app.post("/auth/companies/switch", async (req, reply) => {
    const u = requireAuth(req);
    const { userId } = z.object({ userId: z.string().uuid() }).parse(req.body);
    if (u.deviceId) throw new HttpError(409, "device_session", "A session opened on an enrolled handheld stays in its company. Sign in again to use another one.");
    const target = (await db.query("SELECT * FROM auth_linked_user($1, $2)", [u.id, userId])).rows[0];
    if (!target || target.portal_customer) throw new HttpError(404, "not_found", "That account is not linked to yours.");
    const targetMfa = await runAsTenant(target.tenant_id, async () => !!(await db.query("SELECT 1 FROM user_mfa WHERE user_id = $1 AND enabled_at IS NOT NULL", [target.id])).rowCount);
    // Switching must not be a way around the other company's second step: it only counts if this session has proved one too.
    if (config.mfaEnabled && targetMfa && !(u.mfaEnabled && u.mfaVerifiedAt)) throw new HttpError(403, "mfa_required_for_switch", "That company asks for a two-step code. Sign in there directly.");
    const session = await runAsTenant(target.tenant_id, () => withTx(db, async (tx) => {
      const s = await createSession(tx, target.id, req.headers["user-agent"], null, targetMfa ? new Date() : null);
      await audit(tx, { tenantId: target.tenant_id, userId: target.id, action: "login.switch", entity: u.email });
      return s;
    }));
    const token = req.cookies[config.cookieName];
    if (token) await deleteSession(db, token);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "logout.switch", entity: String(target.email) });
    reply.setCookie(config.cookieName, session.token, { httpOnly: true, sameSite: "lax", secure: config.secureCookies, path: "/", expires: session.expiresAt });
    return { ok: true };
  });
}
