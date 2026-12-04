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
  requestsPerMinute: Number(process.env.RATE_LIMIT_MAX ?? 3000),
  maxFailedLogins: 5,
  lockMinutes: 15,
};
