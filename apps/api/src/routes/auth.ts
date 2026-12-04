import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { DUMMY_HASH, verifyPassword } from "../auth/password.js";
import { createSession, deleteSession } from "../auth/sessions.js";
import { HttpError } from "../errors.js";
import { requireAuth } from "../plugins/auth.js";

const Login = z.object({ tenant: z.string().min(1).max(60), email: z.string().email().max(200), password: z.string().min(1).max(200) });
const INVALID = new HttpError(401, "invalid_credentials", "Wrong email or password.");

export function authRoutes(app: FastifyInstance, db: Db) {
  app.post("/auth/login", async (req, reply) => {
    const body = Login.parse(req.body);
    const email = body.email.toLowerCase();
    const { rows } = await db.query(
      `SELECT u.id, u.tenant_id, u.password_hash, u.active, u.failed_logins, u.locked_until
         FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.slug = $1 AND u.email = $2`,
      [body.tenant.toLowerCase(), email]
    );
    const u = rows[0];
    if (u?.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(429, "account_locked", "Too many failed attempts. Try again later.");
    // Always do the same amount of work, whether or not the account exists.
    const ok = await verifyPassword(body.password, u?.password_hash ?? (await DUMMY_HASH));
    if (!u || !u.active || !ok) {
      if (u) {
        const fails = u.failed_logins + 1;
        const lock = fails >= config.maxFailedLogins ? new Date(Date.now() + config.lockMinutes * 60_000) : null;
        await db.query("UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1", [u.id, lock ? 0 : fails, lock]);
        await audit(db, { tenantId: u.tenant_id, userId: u.id, action: lock ? "login.locked" : "login.failed", entity: email });
      }
      throw INVALID;
    }
    await db.query("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1", [u.id]);
    const { token, expiresAt } = await createSession(db, u.id, req.headers["user-agent"]);
    await audit(db, { tenantId: u.tenant_id, userId: u.id, action: "login.ok", entity: email });
    reply.setCookie(config.cookieName, token, { httpOnly: true, sameSite: "lax", secure: config.secureCookies, path: "/", expires: expiresAt });
    return { ok: true };
  });

  app.post("/auth/logout", async (req, reply) => {
    const token = req.cookies[config.cookieName];
    if (token) await deleteSession(db, token);
    if (req.auth) await audit(db, { tenantId: req.auth.tenantId, userId: req.auth.id, action: "logout" });
    reply.clearCookie(config.cookieName, { path: "/" });
    return { ok: true };
  });

  app.get("/auth/me", async (req) => {
    const u = requireAuth(req);
    return { id: u.id, name: u.name, email: u.email, role: u.role, siteIds: u.siteIds };
  });
}
