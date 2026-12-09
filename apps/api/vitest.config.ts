import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    // One database, tests share it: run files one at a time so truncation between tests is safe.
    fileParallelism: false,
    testTimeout: 30000,
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_test", NODE_ENV: "test", RESEND_API_KEY: "test-key", APP_URL: "https://app.test", MAIL_FROM: "Stokka <test@resend.dev>", RATE_LIMIT_LOGIN_MAX: "100000", LOGIN_DELAY_BASE_MS: "0", RATE_LIMIT_MAX: "1000000", EDI_SECRET_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" },
  },
});
