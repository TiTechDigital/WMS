export const config = {
  databaseUrl: process.env.DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_dev",
  port: Number(process.env.PORT ?? 4000),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  cookieName: "wms_session",
  secureCookies: process.env.NODE_ENV === "production",
  /** Behind a proxy (the web app, a load balancer) set TRUST_PROXY=1 so the client address comes from X-Forwarded-For. */
  trustProxy: process.env.TRUST_PROXY === "1",
  loginsPerIp: Number(process.env.RATE_LIMIT_LOGIN_MAX ?? 20),
  loginWindowMs: 10 * 60 * 1000,
  requestsPerMinute: Number(process.env.RATE_LIMIT_MAX ?? 600),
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
};
