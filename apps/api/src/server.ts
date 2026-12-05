import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";
import { planStartupSeeding, runStartupSeeding, shouldBuildDemoLayouts } from "./startup-seed.js";

const log = (m: string) => console.log(`[startup] ${m}`);
log(`connecting to database host ${(() => { try { return new URL(config.databaseUrl).host; } catch { return "(unreadable DATABASE_URL)"; } })()}`);
const db = createPool();
try { await db.query("SELECT 1"); log("database reachable"); } catch (e) { console.error(`[startup] cannot reach the database: ${(e as Error).message}`); process.exit(1); }
const applied = await migrate(db);
log(`migrations done (${applied.length} applied now)`);
// Free test hosting has no shell, so a brand-new empty database can fill itself with demo data once. Never runs if any company exists.
// It runs after the server is listening: over a remote database it can take minutes, and the host gives up if no port opens meanwhile.
// Demo data is created only outside production (or with the explicit override); see startup-seed.ts. A bad SEED_DEMO_PASSWORD stops the start.
try { planStartupSeeding(process.env); } catch (e) { console.error((e as Error).message); process.exit(1); }
log("starting web server");
const app = buildApp(db, { logger: true, automationWorker: true, snapshotWorker: true });
await app.listen({ port: config.port, host: "0.0.0.0" });
log("web server listening");
await runStartupSeeding(db, process.env, log);
// Companies created before floor plans existed get the plan their location names describe (once; nothing happens if they already have one).
if (shouldBuildDemoLayouts(process.env)) try {
  const { buildDemoLayouts } = await import("./services/demo-layout.js");
  const t = (await db.query("SELECT id FROM tenants WHERE slug = 'demo'")).rows[0];
  if (t) { const n = await buildDemoLayouts(db, t.id); if (n) log(`floor plan drawn for ${n} site(s)`); }
} catch (e) { console.error(`[startup] could not draw the demo floor plan: ${(e as Error).message}`); }
