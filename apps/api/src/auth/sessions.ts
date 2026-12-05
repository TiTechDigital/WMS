import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db.js";
import { config } from "../config.js";
import type { AppRole } from "@/lib/domain/permissions";

export interface AuthUser { id: string; tenantId: string; email: string; name: string; role: AppRole; siteIds: string[]; extraModules: string[]; hiddenModules: string[]; /** Set for a customer-portal login: the client whose goods this person may see, and nothing else. */ portalCustomer: string | null; /** The session this request belongs to. */ sessionId: string; /** The enrolled handheld the session is bound to, if any (decided by the server at sign-in or enrolment, never by a request header). */ deviceId: string | null; /** The person has finished enrolling an authenticator app. */ mfaEnabled: boolean; /** When this session last proved a second factor (null: never). */ mfaVerifiedAt: Date | null; /** The company requires its Admins to have MFA. */ mfaRequiredForAdmins: boolean }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The token is shown once (in the cookie). Only its hash is stored, so a database leak does not leak sessions. */
export async function createSession(db: Db, userId: string, userAgent?: string, deviceId: string | null = null, mfaVerifiedAt: Date | null = null): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);
  await db.query("INSERT INTO sessions(user_id, token_hash, expires_at, user_agent, device_id, mfa_verified_at) VALUES ($1,$2,$3,$4,$5,$6)", [userId, sha(token), expiresAt, userAgent?.slice(0, 200) ?? null, deviceId, mfaVerifiedAt]);
  return { token, expiresAt };
}

export async function userForToken(db: Db, token: string): Promise<AuthUser | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.tenant_id, u.email, u.name, u.role, u.extra_modules, u.hidden_modules, u.portal_customer, s.id AS session_id, s.device_id, s.mfa_verified_at, (m.enabled_at IS NOT NULL) AS mfa_enabled, t.mfa_required_for_admins,
            COALESCE(array_agg(us.site_id) FILTER (WHERE us.site_id IS NOT NULL), '{}') AS site_ids
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN tenants t ON t.id = u.tenant_id LEFT JOIN user_mfa m ON m.user_id = u.id
       LEFT JOIN user_sites us ON us.user_id = u.id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active
      GROUP BY u.id, s.id, m.enabled_at, t.mfa_required_for_admins`,
    [sha(token)]
  );
  const r = rows[0];
  return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, name: r.name, role: r.role, siteIds: r.site_ids, extraModules: r.extra_modules, hiddenModules: r.hidden_modules, portalCustomer: r.portal_customer ?? null, sessionId: r.session_id, deviceId: r.device_id ?? null, mfaEnabled: !!r.mfa_enabled, mfaVerifiedAt: r.mfa_verified_at ?? null, mfaRequiredForAdmins: !!r.mfa_required_for_admins } : null;
}

export const deleteSession = (db: Db, token: string) => db.query("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]);
/** Ends every session opened on a handheld (revoked, re-enrolled or removed). */
export const deleteDeviceSessions = (db: Pick<Db, "query">, deviceId: string) => db.query("DELETE FROM sessions WHERE device_id = $1", [deviceId]);
export const bindSessionToDevice = (db: Pick<Db, "query">, sessionId: string, deviceId: string) => db.query("UPDATE sessions SET device_id = $2 WHERE id = $1", [sessionId, deviceId]);
export const deleteUserSessions = (db: Db, userId: string) => db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
export const markSessionMfa = (db: Pick<Db, "query">, sessionId: string) => db.query("UPDATE sessions SET mfa_verified_at = now() WHERE id = $1", [sessionId]);
