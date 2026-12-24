import { readFileSync } from "node:fs";
import { buildApp } from "./app.ts";
import { openStore } from "./db.ts";

const env = process.env, key = (env.SEMAFORO_KEY_FILE ? readFileSync(env.SEMAFORO_KEY_FILE, "utf8") : env.SEMAFORO_KEY ?? "").trim();
const store = openStore(env.SEMAFORO_DATA ?? "data/semaforo.db");
const app = buildApp({
  store, key, base: (env.SEMAFORO_BASE ?? "").replace(/\/+$/, ""), secure: env.SEMAFORO_INSECURE !== "1", logger: true,
  priceCents: Math.round(Number(env.SEMAFORO_PRICE ?? 0) * 100) || 0, guarantee: env.SEMAFORO_GUARANTEE === "1",
  page: readFileSync(new URL("../dist/semaforo.html", import.meta.url), "utf8"),
});
for (const s of ["SIGTERM", "SIGINT"] as const) process.once(s, () => { void app.close().then(() => { store.close(); process.exit(0); }); });
await app.listen({ host: env.HOST ?? "0.0.0.0", port: Number(env.PORT ?? 4310) });
