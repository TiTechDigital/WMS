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
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_test", NODE_ENV: "test", RATE_LIMIT_LOGIN_MAX: "100000", RATE_LIMIT_MAX: "1000000" },
  },
});
