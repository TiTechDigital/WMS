import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db.js";
import { config } from "../config.js";
import type { AppRole } from "@/lib/domain/permissions";

export interface AuthUser { id: string; tenantId: string; email: string; name: string; role: AppRole; siteIds: string[]; extraModules: string[]; hiddenModules: string[]; /** Set for a customer-portal login: the client whose goods this person may see, and nothing else. */ portalCustomer: string | null; /** The session this request belongs to. */ sessionId: string; /** The enrolled handheld the session is bound to, if any (decided by the server at sign-in or enrolment, never by a request header). */ deviceId: string | null; /** The person has finished enrolling an authenticator app. */ mfaEnabled: boolean; /** When this session last proved a second factor (null: never). */ mfaVerifiedAt: Date | null; /** The company requires its Admins to have MFA. */ mfaRequiredForAdmins: boolean }

/** Connector access tokens start with this. A browser session token never contains a dot, so the two cannot be mistaken for each other. */
export const OAUTH_TOKEN_PREFIX = "stko.";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The token is shown once (in the cookie). Only its hash is stored, so a database leak does not leak sessions. */
export async function createSession(db: Pick<Db, "query">, userId: string, userAgent?: string, deviceId: string | null = null, mfaVerifiedAt: Date | null = null): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);
  await db.query("INSERT INTO sessions(user_id, token_hash, expires_at, user_agent, device_id, mfa_verified_at) VALUES ($1,$2,$3,$4,$5,$6)", [userId, sha(token), expiresAt, userAgent?.slice(0, 200) ?? null, deviceId, mfaVerifiedAt]);
  return { token, expiresAt };
}

export async function userForToken(db: Db, token: string): Promise<AuthUser | null> {
  // Before the request has a company, the runtime role cannot read users or sessions; this one narrow function answers for a token.
  const { rows } = await db.query("SELECT * FROM auth_session_user($1, $2)", [sha(token), config.sessionIdleMinutes]);
  const r = rows[0];
  return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, name: r.name, role: r.role, siteIds: r.site_ids, extraModules: r.extra_modules, hiddenModules: r.hidden_modules, portalCustomer: r.portal_customer ?? null, sessionId: r.session_id, deviceId: r.device_id ?? null, mfaEnabled: !!r.mfa_enabled, mfaVerifiedAt: r.mfa_verified_at ?? null, mfaRequiredForAdmins: !!r.mfa_required_for_admins } : null;
}

export const deleteSession = (db: Db, token: string) => db.query("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]);
/** Ends every session opened on a handheld (revoked, re-enrolled or removed). */
export const deleteDeviceSessions = (db: Pick<Db, "query">, deviceId: string) => db.query("DELETE FROM sessions WHERE device_id = $1", [deviceId]);
export const bindSessionToDevice = (db: Pick<Db, "query">, sessionId: string, deviceId: string) => db.query("UPDATE sessions SET device_id = $2 WHERE id = $1", [sessionId, deviceId]);
export const deleteUserSessions = (db: Db, userId: string) => db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
/** Also refreshes the same person's Claude connector sessions: proving a code in Stokka is how a connector call gets past a "confirm with your code" step. */
export const markSessionMfa = (db: Pick<Db, "query">, sessionId: string) =>
  db.query("UPDATE sessions SET mfa_verified_at = now() WHERE id = $1 OR (oauth_client_id IS NOT NULL AND user_id = (SELECT user_id FROM sessions WHERE id = $1))", [sessionId]);
