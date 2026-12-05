import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db.js";
import { config } from "../config.js";
import type { AppRole } from "@/lib/domain/permissions";

export interface AuthUser { id: string; tenantId: string; email: string; name: string; role: AppRole; siteIds: string[]; extraModules: string[]; hiddenModules: string[]; /** Set for a customer-portal login: the client whose goods this person may see, and nothing else. */ portalCustomer: string | null }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The token is shown once (in the cookie). Only its hash is stored, so a database leak does not leak sessions. */
export async function createSession(db: Db, userId: string, userAgent?: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);
  await db.query("INSERT INTO sessions(user_id, token_hash, expires_at, user_agent) VALUES ($1,$2,$3,$4)", [userId, sha(token), expiresAt, userAgent?.slice(0, 200) ?? null]);
  return { token, expiresAt };
}

export async function userForToken(db: Db, token: string): Promise<AuthUser | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.tenant_id, u.email, u.name, u.role, u.extra_modules, u.hidden_modules, u.portal_customer,
            COALESCE(array_agg(us.site_id) FILTER (WHERE us.site_id IS NOT NULL), '{}') AS site_ids
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN user_sites us ON us.user_id = u.id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active
      GROUP BY u.id`,
    [sha(token)]
  );
  const r = rows[0];
  return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, name: r.name, role: r.role, siteIds: r.site_ids, extraModules: r.extra_modules, hiddenModules: r.hidden_modules, portalCustomer: r.portal_customer ?? null } : null;
}

export const deleteSession = (db: Db, token: string) => db.query("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]);
export const deleteUserSessions = (db: Db, userId: string) => db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
