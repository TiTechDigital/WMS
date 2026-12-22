import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: [process.env.BROWSER ? "test/*.browser.ts" : "test/*.test.ts"], testTimeout: 30_000 } });
