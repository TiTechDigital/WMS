import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";

const log = (m: string) => console.log(`[startup] ${m}`);
log(`connecting to database host ${(() => { try { return new URL(config.databaseUrl).host; } catch { return "(unreadable DATABASE_URL)"; } })()}`);
const db = createPool();
try { await db.query("SELECT 1"); log("database reachable"); } catch (e) { console.error(`[startup] cannot reach the database: ${(e as Error).message}`); process.exit(1); }
const applied = await migrate(db);
log(`migrations done (${applied.length} applied now)`);
// Free test hosting has no shell, so a brand-new empty database can fill itself with demo data once. Never runs if any company exists.
// It runs after the server is listening: over a remote database it can take minutes, and the host gives up if no port opens meanwhile.
const demoPassword = process.env.SEED_DEMO_PASSWORD;
if (demoPassword && demoPassword.length < 12) { console.error("SEED_DEMO_PASSWORD must have 12+ characters."); process.exit(1); }
log("starting web server");
const app = buildApp(db, { logger: true });
await app.listen({ port: config.port, host: "0.0.0.0" });
log("web server listening");
if (demoPassword) {
  try {
    if (!(await db.query("SELECT 1 FROM tenants LIMIT 1")).rowCount) {
      log("creating the demo company (can take a few minutes on a remote database)");
      const { seedDemo } = await import("./seed.js");
      await seedDemo(db, { password: demoPassword });
      log("Demo company created.");
    }
  } catch (e) { console.error(`[startup] demo seed failed: ${(e as Error).message}`); }
}
