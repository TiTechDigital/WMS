import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { forbidden, HttpError } from "../errors.js";
import { userForToken, type AuthUser } from "../auth/sessions.js";
import { can, requiredRole, type Permission } from "@/lib/domain/permissions";

declare module "fastify" {
  interface FastifyRequest { auth: AuthUser | null }
}

/** Reads the session cookie on every request and attaches the signed-in user (or null). */
export function authPlugin(app: FastifyInstance, db: Db) {
  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (req) => {
    const token = req.cookies[config.cookieName];
    req.auth = token ? await userForToken(db, token) : null;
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
