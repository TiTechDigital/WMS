/**
 * What to trust in X-Forwarded-For. Never "everything": Fastify's `true` takes the LEFTMOST entry, which any caller can write.
 *   unset / "0" / "false" : trust nothing; the address is the TCP peer (safe; behind a proxy every user then shares the proxy's address)
 *   "2" (a whole number)  : trust that many proxy hops counted from the server; the address is the entry just beyond them
 *   "10.0.0.0/8,fd00::/8" : trust only proxies whose own address is in the list
 * "1" used to mean "trust everything"; it now means exactly one hop. "true" / "all" / "*" are refused.
 */
export function parseTrustProxy(raw: string | undefined): false | number | string[] {
  const v = (raw ?? "").trim();
  if (v === "" || v === "0" || v.toLowerCase() === "false") return false;
  if (/^\d+$/.test(v)) { const n = Number(v); if (n > 10) throw new Error("TRUST_PROXY: more than 10 proxy hops is not plausible."); return n; }
  if (["true", "all", "*"].includes(v.toLowerCase())) throw new Error("TRUST_PROXY must be a hop count or a list of proxy addresses, never everything.");
  const list = v.split(",").map((x) => x.trim()).filter(Boolean);
  const ok = /^[0-9a-fA-F:.]+(\/\d{1,3})?$/;
  if (!list.length || !list.every((x) => ok.test(x))) throw new Error("TRUST_PROXY must be a hop count or a comma-separated list of IP addresses / CIDR ranges.");
  return list;
}

import { parseEdgeSecrets } from "./edge.js";

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_dev",
  port: Number(process.env.PORT ?? 4000),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  cookieName: "wms_session",
  secureCookies: process.env.NODE_ENV === "production",
  /** Which forwarding proxies to believe; see parseTrustProxy. Decides req.ip, which the rate limits use. */
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  /** Secret(s) shared with the web app's edge. When set, forwarding headers are ignored and the edge's client address is used only if the secret verifies. */
  edgeSecrets: parseEdgeSecrets(process.env.EDGE_SECRETS),
  /** When 1, protected routes refuse any request that did not come through the edge (health checks stay open). Off while rolling out. */
  edgeEnforce: process.env.EDGE_ENFORCE === "1",
  /** Feature flag. Off: MFA is completely inert (no enrolment, no challenge), which is also the rollback. On: needs MFA_ENCRYPTION_KEY. */
  mfaEnabled: process.env.MFA_ENABLED === "1",
  /** How long a verified code counts for sensitive actions (minutes). */
  mfaStepUpMinutes: Number(process.env.MFA_STEP_UP_MINUTES ?? 15),
  /** Minutes without a request after which a session stops working. 0 = no idle limit (the session still ends at its absolute expiry). */
  sessionIdleMinutes: Number(process.env.SESSION_IDLE_MINUTES ?? 120),
  /** First wait (ms) after a wrong password for the same company+email; doubles with each further failure, up to 4 s. 0 turns it off. */
  loginDelayBaseMs: Number(process.env.LOGIN_DELAY_BASE_MS ?? 300),
  loginsPerIp: Number(process.env.RATE_LIMIT_LOGIN_MAX ?? 20),
  loginWindowMs: 10 * 60 * 1000,
  requestsPerMinute: Number(process.env.RATE_LIMIT_MAX ?? 600),
  apiKeyRequestsPerMinute: Number(process.env.API_KEY_RATE_LIMIT ?? 300),
  /** Encrypts EDI credentials at rest (AS2 private keys, SFTP passwords). 32 bytes as hex or base64. */
  ediSecretKey: process.env.EDI_SECRET_KEY ?? "",
  /** Email through Resend. Without a key nothing is sent (the reset link is only logged in development). */
  resendApiKey: process.env.RESEND_API_KEY ?? "",
  mailFrom: process.env.MAIL_FROM ?? "Stokka <onboarding@resend.dev>",
  /** While no sending domain is verified, set this to the Resend account email: every message is delivered there. */
  mailRedirectTo: process.env.MAIL_REDIRECT_TO ?? "",
  /** Address of the web app, used in links inside emails. Defaults to the first allowed origin. */
  appUrl: (process.env.APP_URL ?? (process.env.ALLOWED_ORIGINS ?? "http://localhost:3000").split(",")[0]).replace(/\/$/, ""),
  resetTtlMinutes: 60,
  inviteTtlHours: 168,
  maxFailedLogins: 5,
  lockMinutes: 15,
  /** Stokka AI. The key stays on the server; without it the assistant reports itself unavailable. */
  groqApiKey: process.env.GROQ_API_KEY ?? "",
  groqBaseUrl: (process.env.GROQ_BASE_URL ?? "https://api.groq.com/openai/v1").replace(/\/$/, ""),
  /** Stokka MCP connector (Claude). Off unless MCP_ENABLED=1: then no route of it exists, which is also the rollback. */
  mcpEnabled: process.env.MCP_ENABLED === "1",
  /** The public address of the connector, no trailing slash (the host people type into Claude). Sign-in documents and the 401 hint point here. */
  mcpPublicUrl: (process.env.MCP_PUBLIC_URL ?? "").replace(/\/$/, ""),
  /** Hosts allowed as the return address of a connector sign-in. Loopback addresses (Claude Code) are always allowed over http. */
  mcpRedirectHosts: (process.env.MCP_REDIRECT_HOSTS ?? "claude.ai,claude.com,chatgpt.com").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
  mcpAccessMinutes: Number(process.env.MCP_ACCESS_MINUTES ?? 60),
  mcpRefreshDays: Number(process.env.MCP_REFRESH_DAYS ?? 30),
  mcpRegistrationsPer10Min: Number(process.env.MCP_REGISTRATIONS_PER_10_MIN ?? 30),
  mcpCallsPerMinute: Number(process.env.MCP_CALLS_PER_MINUTE ?? 120),
  aiProvider: process.env.AI_PROVIDER ?? "groq",
  aiModel: process.env.AI_MODEL ?? "llama-3.3-70b-versatile",
  /** Models a company may choose from. */
  aiModels: (process.env.AI_ALLOWED_MODELS ?? "llama-3.3-70b-versatile,openai/gpt-oss-120b,llama-3.1-8b-instant").split(",").map((m) => m.trim()).filter(Boolean),
  aiMaxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS ?? 1500),
  aiMaxToolRounds: 6,
  aiDailyTokensPerTenant: Number(process.env.AI_DAILY_TOKENS_PER_TENANT ?? 500_000),
  aiMessagesPerMinute: Number(process.env.AI_MESSAGES_PER_MINUTE ?? 12),
  /** US dollars per million tokens [input, output], used for the cost estimate. Check against the provider's price list; override with AI_PRICES='{"model":[in,out]}'. */
  aiPrices: { "llama-3.3-70b-versatile": [0.59, 0.79], "openai/gpt-oss-120b": [0.15, 0.6], "llama-3.1-8b-instant": [0.05, 0.08], ...JSON.parse(process.env.AI_PRICES ?? "{}") } as Record<string, [number, number]>,
};
