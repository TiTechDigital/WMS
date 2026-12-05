import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { forbidden, HttpError } from "../errors.js";
import { userForToken, type AuthUser } from "../auth/sessions.js";
import { can, requiredRole, type Permission } from "@/lib/domain/permissions";

declare module "fastify" {
  interface FastifyRequest { auth: AuthUser | null; clientIp: string; viaEdge: boolean }
}

/** Reads the session cookie on every request and attaches the signed-in user (or null). */
export function authPlugin(app: FastifyInstance, db: Db) {
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (req) => {
    const token = req.cookies[config.cookieName];
    req.auth = token ? await userForToken(db, token) : null;
  });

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

  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0].replace(/\/{2,}/g, "/");
    if (path.startsWith("/auth/") || path.startsWith("/agent/") || path === "/devices/enroll" || path === "/devices/heartbeat" || path === "/health") return;
    const id = req.headers["x-device-id"], key = req.headers["x-device-token"];
    let enrolled = false;
    if (typeof id === "string" && typeof key === "string" && id) {
      const d = /^[0-9a-f-]{36}$/.test(id) ? (await db.query("SELECT tenant_id, active, token_hash FROM devices WHERE id = $1 AND kind = 'handheld'", [id])).rows[0] : null;
      const given = Buffer.from(createHash("sha256").update(key).digest("hex")), have = Buffer.from(d?.token_hash ?? "");
      const ok = d && d.token_hash && d.active && given.length === have.length && timingSafeEqual(given, have) && (!req.auth || d.tenant_id === req.auth.tenantId);
      if (!ok) throw new HttpError(403, "device_locked", "This device is switched off or no longer enrolled. Ask an Admin.");
      enrolled = true;
    }
    if (!enrolled && req.auth && req.headers["x-client"] === "handheld" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const r = (await db.query("SELECT require_enrolled_handhelds AS r FROM tenants WHERE id = $1", [req.auth.tenantId])).rows[0];
      if (r?.r) throw new HttpError(403, "device_required", "This company only allows changes from enrolled handhelds. Enrol this device first.");
    }
  });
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
