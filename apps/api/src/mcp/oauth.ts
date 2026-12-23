/**
 * Sign-in for the Stokka connector: OAuth 2.0 authorization code with PKCE (S256), dynamic client registration, rotating refresh tokens.
 * The person approves on a Stokka page while signed in to Stokka; Claude never sees a password. An access token is an ordinary session
 * of that person (marked with the client), so expiry, idle timeout, revocation and the second-factor state all behave as in the app.
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { runAsTenant, withTx, type Db } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { HttpError } from "../errors.js";
import { requireAuth, requireStepUp } from "../plugins/auth.js";
import { OAUTH_TOKEN_PREFIX } from "../auth/sessions.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const b64u = (buf: Buffer) => buf.toString("base64url");
export const SCOPE = "stokka";

/** Where a sign-in may send the person back to: an allow-listed host over https, or this machine over http (Claude Code). */
export function redirectAllowed(uri: string): boolean {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  return u.protocol === "https:" && config.mcpRedirectHosts.includes(u.hostname.toLowerCase());
}

/** The same address with a loopback port ignored, as the connector's clients choose a free port each time. */
const sameRedirect = (registered: string, given: string) => {
  if (registered === given) return true;
  try {
    const a = new URL(registered), g = new URL(given);
    const loop = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
    return a.protocol === "http:" && g.protocol === "http:" && loop(a.hostname) && a.hostname === g.hostname && a.pathname === g.pathname && a.search === g.search;
  } catch { return false; }
};

/** The ids handed out by /oauth/register: 18 random bytes. */
const ISSUED_ID = /^stk_[A-Za-z0-9_-]{24}$/;
const hostedAppName = (uri: string) => {
  const host = new URL(uri).hostname.toLowerCase();
  return host === "chatgpt.com" ? "ChatGPT" : host === "claude.ai" || host === "claude.com" ? "Claude" : host;
};

const oauthError = (reply: FastifyReply, status: number, error: string, description: string) =>
  reply.code(status).header("cache-control", "no-store").header("pragma", "no-cache").send({ error, error_description: description });

export function oauthRoutes(app: FastifyInstance, db: Db) {
  const base = () => config.mcpPublicUrl;

  // ---- discovery (public)
  const resource = () => ({ resource: `${base()}/mcp`, authorization_servers: [base()], bearer_methods_supported: ["header"], scopes_supported: [SCOPE], resource_name: "Stokka WMS" });
  app.get("/.well-known/oauth-protected-resource", async () => resource());
  app.get("/.well-known/oauth-protected-resource/mcp", async () => resource());
  const meta = () => ({
    issuer: base(), authorization_endpoint: `${base()}/oauth/authorize`, token_endpoint: `${base()}/oauth/token`, registration_endpoint: `${base()}/oauth/register`,
    revocation_endpoint: `${base()}/oauth/revoke`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: [SCOPE],
  });
  app.get("/.well-known/oauth-authorization-server", async () => meta());
  app.get("/.well-known/oauth-authorization-server/mcp", async () => meta());

  // The token endpoints take form bodies.
  if (!app.hasContentTypeParser("application/x-www-form-urlencoded")) {
    app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 20_000 }, (_req, body, done) => {
      try { done(null, Object.fromEntries(new URLSearchParams(String(body)))); } catch (e) { done(e as Error); }
    });
  }

  // ---- dynamic client registration (RFC 7591): public clients only, return addresses must be allow-listed
  app.post("/oauth/register", async (req, reply) => {
    const body = z.object({ client_name: z.string().trim().min(1).max(80).default("MCP client"), redirect_uris: z.array(z.string().max(500)).min(1).max(10) }).safeParse(req.body ?? {});
    if (!body.success) return oauthError(reply, 400, "invalid_client_metadata", "client_name and redirect_uris are required.");
    const bad = body.data.redirect_uris.find((u) => !redirectAllowed(u));
    if (bad) return oauthError(reply, 400, "invalid_redirect_uri", "A redirect address is not allowed for this connector.");
    const clientId = `stk_${b64u(randomBytes(18))}`;
    await db.query("SELECT oauth_client_add($1, $2, $3)", [clientId, body.data.client_name, body.data.redirect_uris]);
    return reply.code(201).header("cache-control", "no-store").send({
      client_id: clientId, client_name: body.data.client_name, redirect_uris: body.data.redirect_uris,
      token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: SCOPE,
    });
  });

  // ---- the approval page's two calls (cookie session of the web app; the web app proxies /api/* here)
  const Ask = z.object({ client_id: z.string().max(80), redirect_uri: z.string().max(500), code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), code_challenge_method: z.literal("S256"), state: z.string().max(4096).optional() });
  type Client = { client_id: string; client_name: string; redirect_uris: string[]; lost?: boolean };
  /**
   * The app that asks. Hosted apps register once and reuse their id for good, so if our register was lost (a database moved without its rows) nobody could
   * connect them again. An id of the shape we issue, returning to an allow-listed https host, is therefore still shown to the person and is written back
   * only when they approve. This opens nothing: anyone may register the same return address at /oauth/register.
   */
  async function clientFor(clientId: string, redirectUri: string): Promise<Client> {
    const c = (await db.query("SELECT * FROM oauth_client_get($1)", [clientId])).rows[0] as Client | undefined;
    if (redirectAllowed(redirectUri)) {
      if (c?.redirect_uris.some((r) => sameRedirect(r, redirectUri))) return c;
      if (!c && ISSUED_ID.test(clientId) && redirectUri.startsWith("https://")) return { client_id: clientId, client_name: hostedAppName(redirectUri), redirect_uris: [redirectUri], lost: true };
    }
    throw new HttpError(400, "invalid_request", "This connector request is not valid.");
  }
  app.get("/oauth/authorize/info", async (req) => {
    if (!config.mcpEnabled) throw new HttpError(404, "not_found", "Not found.");
    const u = requireAuth(req);
    if (u.portalCustomer) throw new HttpError(403, "portal_only", "This login is for the customer portal only.");
    const a = Ask.parse(req.query);
    const c = await clientFor(a.client_id, a.redirect_uri);
    const company = (await db.query("SELECT name FROM tenants WHERE id = $1", [u.tenantId])).rows[0]?.name ?? "";
    return { clientName: c.client_name, redirectHost: new URL(a.redirect_uri).host, user: { name: u.name, email: u.email, role: u.role }, company, stepUpRequired: false };
  });
  app.post("/oauth/authorize/decision", async (req) => {
    if (!config.mcpEnabled) throw new HttpError(404, "not_found", "Not found.");
    const u = requireAuth(req);
    if (u.portalCustomer) throw new HttpError(403, "portal_only", "This login is for the customer portal only.");
    const a = Ask.extend({ approve: z.boolean() }).parse(req.body);
    const c = await clientFor(a.client_id, a.redirect_uri);
    const back = new URL(a.redirect_uri);
    if (a.state) back.searchParams.set("state", a.state);
    if (!a.approve) {
      back.searchParams.set("error", "access_denied");
      return { redirect: back.toString() };
    }
    requireStepUp(req); // a person with two-step sign-in must have proved a code recently before they hand their access to a connector
    if (c.lost) {
      await db.query("SELECT oauth_client_add($1, $2, $3)", [c.client_id, c.client_name, c.redirect_uris]).catch(async (e: { code?: string }) => {
        if (e.code !== "23505") throw e; // approved twice at the same moment: the first one wrote it, and it must be for the same address
        await clientFor(a.client_id, a.redirect_uri);
      });
    }
    const code = b64u(randomBytes(32));
    await db.query("SELECT oauth_code_add($1, $2, $3, $4, $5, $6, 120)", [sha(code), c.client_id, u.id, a.redirect_uri, a.code_challenge, u.mfaVerifiedAt]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mcp.authorized", entity: c.client_id, details: { clientName: c.client_name, ...(c.lost ? { registrationRestored: true } : {}) } });
    back.searchParams.set("code", code);
    return { redirect: back.toString() };
  });

  // ---- token endpoint
  async function openSession(tenantId: string, userId: string, clientId: string, mfaAt: Date | null, family: string) {
    return runAsTenant(tenantId, () => withTx(db, async (tx) => {
      const token = OAUTH_TOKEN_PREFIX + b64u(randomBytes(32));
      const expires = new Date(Date.now() + config.mcpAccessMinutes * 60_000);
      await tx.query("INSERT INTO sessions(user_id, token_hash, expires_at, user_agent, mfa_verified_at, oauth_client_id) VALUES ($1,$2,$3,$4,$5,$6)", [userId, sha(token), expires, "Claude connector", mfaAt, clientId]);
      const refresh = b64u(randomBytes(32));
      await tx.query("SELECT oauth_refresh_add($1, $2, $3, $4, $5, $6)", [sha(refresh), family, clientId, userId, mfaAt, config.mcpRefreshDays]);
      return { access_token: token, token_type: "Bearer", expires_in: config.mcpAccessMinutes * 60, refresh_token: refresh, scope: SCOPE };
    }));
  }
  app.post("/oauth/token", async (req, reply) => {
    if (!config.mcpEnabled) return oauthError(reply, 404, "invalid_request", "Not found.");
    const f = (req.body ?? {}) as Record<string, string | undefined>;
    reply.header("cache-control", "no-store").header("pragma", "no-cache");
    const clientId = String(f.client_id ?? "");
    if (f.grant_type === "authorization_code") {
      if (!f.code || !f.code_verifier || !f.redirect_uri || !clientId) return oauthError(reply, 400, "invalid_request", "code, code_verifier, redirect_uri and client_id are required.");
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(f.code_verifier)) return oauthError(reply, 400, "invalid_grant", "The code verifier is not valid.");
      const row = (await db.query("SELECT * FROM oauth_code_take($1)", [sha(f.code)])).rows[0];
      if (!row || row.client_id !== clientId || !sameRedirect(row.redirect_uri, f.redirect_uri)) return oauthError(reply, 400, "invalid_grant", "The code is not valid or has expired.");
      if (b64u(createHash("sha256").update(f.code_verifier).digest()) !== row.code_challenge) return oauthError(reply, 400, "invalid_grant", "The code verifier does not match.");
      const out = await openSession(row.tenant_id, row.user_id, clientId, row.mfa_verified_at, randomUUID());
      await runAsTenant(row.tenant_id, () => audit(db, { tenantId: row.tenant_id, userId: row.user_id, action: "mcp.token.issued", entity: clientId }));
      return out;
    }
    if (f.grant_type === "refresh_token") {
      if (!f.refresh_token || !clientId) return oauthError(reply, 400, "invalid_request", "refresh_token and client_id are required.");
      const row = (await db.query("SELECT * FROM oauth_refresh_take($1, $2)", [sha(f.refresh_token), clientId])).rows[0];
      if (!row) return oauthError(reply, 400, "invalid_grant", "The refresh token is not valid or has expired.");
      return openSession(row.tenant_id, row.user_id, clientId, row.mfa_verified_at, row.family);
    }
    return oauthError(reply, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  });

  // ---- revocation (RFC 7009): always answers 200
  app.post("/oauth/revoke", async (req, reply) => {
    const f = (req.body ?? {}) as Record<string, string | undefined>;
    if (config.mcpEnabled && f.token && f.client_id) {
      await db.query("SELECT oauth_refresh_revoke($1, $2)", [sha(f.token), f.client_id]);
    }
    return reply.header("cache-control", "no-store").send({});
  });
}
