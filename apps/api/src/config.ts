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
  /** Stokka AI. The key stays on the server; without it the assistant reports itself unavailable. */
  groqApiKey: process.env.GROQ_API_KEY ?? "",
  groqBaseUrl: (process.env.GROQ_BASE_URL ?? "https://api.groq.com/openai/v1").replace(/\/$/, ""),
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
