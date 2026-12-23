import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";

/**
 * Browser tests against the REAL backend: a fresh Postgres database is migrated and seeded, the API starts on 4100,
 * and the web app is built in API mode (into .next-api) and served on 3200. Run with `npm run test:e2e:api`.
 */
const API = 4100, WEB = 3200;
const DB = process.env.E2E_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_e2e";
const PREINSTALLED = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "e2e-api",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${WEB}`,
    trace: "off",
    launchOptions: { ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}) },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // The database is prepared as its owner; the API then runs as the restricted runtime role (wms_app), so these tests exercise row-level security too.
      command: `cd apps/api && npx tsx scripts/e2e-prepare.ts && DATABASE_URL='${DB}?options=-c%20role%3Dwms_app' MIGRATION_DATABASE_URL='${DB}' npx tsx src/server.ts`,
      env: { DATABASE_URL: DB, PORT: String(API), TRUST_PROXY: "1", ALLOWED_ORIGINS: `http://localhost:${WEB}`, EDGE_SECRETS: "e2e-edge-secret-0123456789abcdef-aaaa,e2e-edge-secret-0123456789abcdef-bbbb", EDGE_ENFORCE: "1", RATE_LIMIT_LOGIN_MAX: "100000", LOGIN_DELAY_BASE_MS: "0", RATE_LIMIT_MAX: "1000000", AI_PROVIDER: "mock", MCP_ENABLED: "1", MCP_PUBLIC_URL: "https://stokka.example.com" },
      url: `http://localhost:${API}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npx next build && npx next start -p ${WEB}`,
      env: { EDGE_SECRET: "e2e-edge-secret-0123456789abcdef-aaaa", NEXT_PUBLIC_API_MODE: "1", API_URL: `http://localhost:${API}`, NEXT_DIST_DIR: ".next-api" },
      url: `http://localhost:${WEB}/login`,
      reuseExistingServer: false,
      timeout: 300_000,
    },
  ],
});
