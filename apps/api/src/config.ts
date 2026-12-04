export const config = {
  databaseUrl: process.env.DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_dev",
  port: Number(process.env.PORT ?? 4000),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  cookieName: "wms_session",
  secureCookies: process.env.NODE_ENV === "production",
  maxFailedLogins: 5,
  lockMinutes: 15,
};
