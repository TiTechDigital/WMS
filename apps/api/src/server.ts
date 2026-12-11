import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";
import { resolveMcpPublicUrl } from "./mcp/startup-check.js";
import { runReviewerSandbox } from "./reviewer-sandbox.js";
import { planStartupSeeding, runStartupSeeding, shouldBuildDemoLayouts } from "./startup-seed.js";

const log = (m: string) => console.log(`[startup] ${m}`);
log(`connecting to database host ${(() => { try { return new URL(config.databaseUrl).host; } catch { return "(unreadable DATABASE_URL)"; } })()}`);
// The app connects as a restricted runtime role (DATABASE_URL). Schema changes and seeding need the owner role (MIGRATION_DATABASE_URL);
// Development may use one connection for both.
const db = createPool();
const ownerDb = process.env.MIGRATION_DATABASE_URL ? createPool(process.env.MIGRATION_DATABASE_URL) : db;
try { await db.query("SELECT 1"); log("database reachable"); } catch (e) { console.error(`[startup] cannot reach the database: ${(e as Error).message}`); process.exit(1); }
if (process.env.NODE_ENV === "production") {
  if (ownerDb === db) throw new Error("Production requires MIGRATION_DATABASE_URL and a separate restricted DATABASE_URL.");
  const { rows } = await db.query(`
    SELECT EXISTS (
      SELECT 1 FROM pg_roles r
       WHERE (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb)
         AND pg_has_role(session_user, r.oid, 'MEMBER')
    ) OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND pg_has_role(session_user, c.relowner, 'MEMBER')
    ) AS unrestricted
  `);
  if (rows[0]?.unrestricted !== false) throw new Error("The runtime database role must be restricted and must not own application tables.");
  const owner = (await ownerDb.query("SELECT current_user AS role")).rows[0].role;
  const { rows: membership } = await db.query("SELECT pg_has_role(session_user, $1::name, 'MEMBER') AS can_use_owner", [owner]);
  if (membership[0].can_use_owner) throw new Error("The runtime database role must be separate from the migration role.");
}
const applied = await migrate(ownerDb);
log(`migrations done (${applied.length} applied now)`);
// Free test hosting has no shell, so a brand-new empty database can fill itself with demo data once. Never runs if any company exists.
// It runs after the server is listening: over a remote database it can take minutes, and the host gives up if no port opens meanwhile.
// Demo data is created only outside production (or with the explicit override); see startup-seed.ts. A bad SEED_DEMO_PASSWORD stops the start.
try { planStartupSeeding(process.env); } catch (e) { console.error((e as Error).message); process.exit(1); }
log("starting web server");
if (config.mcpEnabled) {
  try {
    const r = resolveMcpPublicUrl(config, process.env.NODE_ENV === "production");
    config.mcpPublicUrl = r.url;
    log(`claude connector on at ${r.url}${r.usedFallback ? " (MCP_PUBLIC_URL was not set: using APP_URL)" : ""}`);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
const app = buildApp(db, { logger: true, automationWorker: true, channelWorker: true, dockWorker: true, ediWorker: true, snapshotWorker: true, auditSealWorker: true });
await app.listen({ port: config.port, host: "0.0.0.0" });
log("web server listening");
await runStartupSeeding(ownerDb, process.env, log);
await runReviewerSandbox(ownerDb, process.env, log);
// Companies created before floor plans existed get the plan their location names describe (once; nothing happens if they already have one).
if (shouldBuildDemoLayouts(process.env)) try {
  const { buildDemoLayouts } = await import("./services/demo-layout.js");
  const t = (await ownerDb.query("SELECT id FROM tenants WHERE slug = 'demo'")).rows[0];
  if (t) { const n = await buildDemoLayouts(ownerDb, t.id); if (n) log(`floor plan drawn for ${n} site(s)`); }
} catch (e) { console.error(`[startup] could not draw the demo floor plan: ${(e as Error).message}`); }
