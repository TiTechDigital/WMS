import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash, timingSafeEqual } from "node:crypto";
import { enterTenantScope, runAsTenant, type Db } from "../db.js";
import { config } from "../config.js";
import { forbidden, HttpError } from "../errors.js";
import { OAUTH_TOKEN_PREFIX, userForToken, type AuthUser } from "../auth/sessions.js";
import { can, requiredRole, type Permission } from "@/lib/domain/permissions";

declare module "fastify" {
  interface FastifyRequest { auth: AuthUser | null; clientIp: string; viaEdge: boolean; internal: boolean }
}

/** Reads the session cookie on every request and attaches the signed-in user (or null). */
export function authPlugin(app: FastifyInstance, db: Db, opts: { mcpSecret?: string } = {}) {
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (req) => {
    // A connector (Claude) access token is accepted in two places only: as the bearer of /mcp, and as the cookie of the in-process call the connector makes for a tool
    // (marked with a per-process secret). Anywhere else it is ignored, so a stolen connector token cannot be used as a browser session on the rest of the API,
    // and an ordinary browser session cannot be used as a connector token.
    const path = req.url.split("?")[0];
    const bearer = config.mcpEnabled && path === "/mcp" && req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : undefined;
    const token = bearer ?? req.cookies[config.cookieName];
    const isOauth = !!token?.startsWith(OAUTH_TOKEN_PREFIX);
    const inner = !!opts.mcpSecret && req.headers["x-internal-mcp"] === opts.mcpSecret;
    const allowed = bearer !== undefined ? isOauth : isOauth ? inner : true;
    req.auth = token && allowed ? await userForToken(db, token) : null;
    const expectedAccount = req.headers["x-stokka-account"];
    if (expectedAccount !== undefined && (!req.auth || expectedAccount !== `${req.auth.tenantId}:${req.auth.id}`)) {
      throw new HttpError(401, "account_changed", "Sign in to the account that opened this page.");
    }
  });
  // From here on the handler (and everything it awaits) works as the signed-in person's company: the database enforces it, not just the queries' WHERE clauses.
  app.addHook("preHandler", (req, _reply, done) => { if (req.auth) enterTenantScope(req.auth.tenantId, done); else done(); });

  /**
   * A handheld that sends its device key is checked on every request: a switched-off or re-issued device is refused by the server,
   * not just by its own screen. A company can also require that writes from the handheld screens come from an enrolled device.
   */
  // A customer-portal login may use the portal and sign in or out, and nothing else: every other route refuses it by default.
  app.addHook("onRequest", async (req) => {
    if (!req.auth?.portalCustomer) return;
    const path = req.url.split("?")[0].replace(/\/{2,}/g, "/");
    if (path.startsWith("/portal/") || path.startsWith("/auth/") || path === "/health") return;
    throw new HttpError(403, "portal_only", "This login is for the customer portal only.");
  });

  // Second factor: a session that has not proved it (or an Admin the company requires to enrol) can reach /auth/* and nothing else. Fails closed.
  app.addHook("onRequest", async (req) => {
    const u = req.auth;
    if (!u || !config.mfaEnabled || req.internal) return;
    const pending = u.mfaEnabled && !u.mfaVerifiedAt;
    const mustEnrol = u.role === "Admin" && u.mfaRequiredForAdmins && !u.mfaEnabled;
    if (!pending && !mustEnrol) return;
    const path = req.url.split("?")[0].replace(/\/{2,}/g, "/");
    if (path.startsWith("/auth/") || path === "/health") return;
    throw new HttpError(403, "mfa_required", pending ? "Enter your two-step sign-in code to continue." : "Your company requires two-step sign-in. Set it up to continue.");
  });

  app.addHook("onRequest", async (req) => {
    if (req.internal) return;
    const path = req.url.split("?")[0].replace(/\/{2,}/g, "/");
    if (path.startsWith("/auth/") || path.startsWith("/agent/") || path === "/devices/enroll" || path === "/devices/heartbeat" || path === "/health") return;
    if (!req.auth) return; // nothing to check a device against; the route itself answers 401 where it needs a person
    const tenantId = req.auth.tenantId;
    const id = req.headers["x-device-id"], key = req.headers["x-device-token"];
    let enrolled = false;
    if (typeof id === "string" && typeof key === "string" && id) {
      if (!(await deviceCredentialsValid(db, id, key, tenantId))) throw new HttpError(403, "device_locked", "This device is switched off or no longer enrolled. Ask an Admin.");
      enrolled = true;
    }
    if (req.auth?.deviceId) {
      // A session opened on a handheld works only from that handheld. The binding is read from the server's own session row, never from a header.
      if (!enrolled || id !== req.auth.deviceId) throw new HttpError(403, "device_locked", "This session belongs to an enrolled device. Sign in again on it.");
    } else if (req.auth && req.auth.role === "Operator" && path !== "/device-policy") {
      const r = (await runAsTenant(tenantId, () => db.query("SELECT operators_need_device AS r FROM tenants WHERE id = $1", [tenantId]))).rows[0];
      if (r?.r) throw new HttpError(403, "device_required", "Operators in this company work only from an enrolled handheld. Enrol this device first.");
    }
    if (!enrolled && req.auth && req.headers["x-client"] === "handheld" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const r = (await runAsTenant(tenantId, () => db.query("SELECT require_enrolled_handhelds AS r FROM tenants WHERE id = $1", [tenantId]))).rows[0];
      if (r?.r) throw new HttpError(403, "device_required", "This company only allows changes from enrolled handhelds. Enrol this device first.");
    }
  });
}

/** True when the id/key pair is an active, enrolled handheld (of the given company, when one is known). Constant-time on the key. */
export async function deviceCredentialsValid(db: Db, id: string, key: string, tenantId?: string): Promise<boolean> {
  const d = /^[0-9a-f-]{36}$/.test(id) && tenantId ? (await runAsTenant(tenantId, () => db.query("SELECT tenant_id, active, token_hash FROM devices WHERE id = $1 AND kind = 'handheld'", [id]))).rows[0] : null;
  const given = Buffer.from(createHash("sha256").update(key).digest("hex")), have = Buffer.from(d?.token_hash ?? "");
  return !!(d && d.token_hash && d.active && given.length === have.length && timingSafeEqual(given, have) && (!tenantId || d.tenant_id === tenantId));
}

/**
 * Re-check of the second factor before a sensitive action (users, permissions, security settings, device enrolment, AI switches).
 * A person with two-step sign-in must have proved a code within the last MFA_STEP_UP_MINUTES; a person without it is not asked (it cannot be asked of them).
 */
export function requireStepUp(req: FastifyRequest) {
  const u = requireAuth(req);
  if (!config.mfaEnabled || !u.mfaEnabled) return;
  if (!u.mfaVerifiedAt || Date.now() - new Date(u.mfaVerifiedAt).getTime() > config.mfaStepUpMinutes * 60_000) {
    throw new HttpError(403, "mfa_step_up_required", "Confirm with your two-step sign-in code to do this.");
  }
}

export function requireAuth(req: FastifyRequest): AuthUser {
  if (!req.auth) throw new HttpError(401, "unauthenticated", "Sign in to continue.");
  return req.auth;
}

/** The server-side twin of the frontend's role table: same permissions, enforced where it cannot be bypassed. */
export function requirePermission(req: FastifyRequest, permission: Permission): AuthUser {
  const u = requireAuth(req);
  if (!can(u.role, permission)) throw forbidden(`This needs the ${requiredRole(permission)} role or higher.`);
  return u;
}

/** A user may only touch sites they were given; a site of another tenant is simply "not found". */
export function requireSite(u: AuthUser, siteId: string) {
  if (!u.siteIds.includes(siteId)) throw new HttpError(404, "not_found", "Site not found.");
}

export type Reply = FastifyReply;
