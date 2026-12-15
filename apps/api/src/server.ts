import cluster from "node:cluster";
import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";
import { resolveMcpPublicUrl } from "./mcp/startup-check.js";
import { runReviewerSandbox } from "./reviewer-sandbox.js";
import { planStartupSeeding, runStartupSeeding, shouldBuildDemoLayouts } from "./startup-seed.js";

// API_WORKERS=N (N > 1) runs N API processes that share the port, so a busy server uses more than one CPU core.
// Unset or 1 keeps the single process used so far. The primary process does the startup work once (checks, migrations, seeding);
// background jobs (automation, channel sync, dock alerts, EDI, snapshots, audit sealing) run in exactly one worker.
const WORKERS = Math.max(1, Math.floor(Number(process.env.API_WORKERS ?? "1")) || 1);
const isWorker = WORKERS > 1 && cluster.isWorker;
const runsBackground = !isWorker || process.env.API_BACKGROUND === "1";
const log = (m: string) => console.log(`[${isWorker ? "worker " + process.pid : "startup"}] ${m}`);
log(`connecting to database host ${(() => { try { return new URL(config.databaseUrl).host; } catch { return "(unreadable DATABASE_URL)"; } })()}`);
// The app connects as a restricted runtime role (DATABASE_URL). Schema changes and seeding need the owner role (MIGRATION_DATABASE_URL);
// Development may use one connection for both.
const db = createPool();
const ownerDb = !isWorker && process.env.MIGRATION_DATABASE_URL ? createPool(process.env.MIGRATION_DATABASE_URL) : db;
if (!isWorker) {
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
}
// Free test hosting has no shell, so a brand-new empty database can fill itself with demo data once. Never runs if any company exists.
// It runs after the server is listening: over a remote database it can take minutes, and the host gives up if no port opens meanwhile.
// Demo data is created only outside production (or with the explicit override); see startup-seed.ts. A bad SEED_DEMO_PASSWORD stops the start.
if (!isWorker) try { planStartupSeeding(process.env); } catch (e) { console.error((e as Error).message); process.exit(1); }
log("starting web server");
if (config.mcpEnabled) {
  try {
    const r = resolveMcpPublicUrl(config, process.env.NODE_ENV === "production");
    config.mcpPublicUrl = r.url;
    log(`claude connector on at ${r.url}${r.usedFallback ? " (MCP_PUBLIC_URL was not set: using APP_URL)" : ""}`);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
if (WORKERS > 1 && cluster.isPrimary) {
  // Primary: keep the workers alive. A worker that dies is replaced (and the one that runs the background jobs stays unique).
  let crashes = 0;
  const spawn = (background: boolean) => {
    const w = cluster.fork({ API_BACKGROUND: background ? "1" : "0" });
    w.on("exit", (code, signal) => {
      log(`worker ${w.process.pid} stopped (${signal ?? code})`);
      if (++crashes > 10) { console.error("[startup] workers keep crashing, giving up"); process.exit(1); }
      setTimeout(() => { crashes = Math.max(0, crashes - 1); }, 60_000).unref();
      setTimeout(() => spawn(background), 1000);
    });
  };
  for (let i = 0; i < WORKERS; i++) spawn(i === 0);
  log(`${WORKERS} API workers started`);
  await new Promise<void>((resolve) => cluster.once("listening", () => resolve()));
} else {
const app = buildApp(db, { logger: true, automationWorker: runsBackground, channelWorker: runsBackground, dockWorker: runsBackground, ediWorker: runsBackground, snapshotWorker: runsBackground, auditSealWorker: runsBackground });
await app.listen({ port: config.port, host: "0.0.0.0" });
log("web server listening");
}
if (isWorker) await new Promise<never>(() => undefined);
await runStartupSeeding(ownerDb, process.env, log);
await runReviewerSandbox(ownerDb, process.env, log);
// Companies created before floor plans existed get the plan their location names describe (once; nothing happens if they already have one).
if (shouldBuildDemoLayouts(process.env)) try {
  const { buildDemoLayouts } = await import("./services/demo-layout.js");
  const t = (await ownerDb.query("SELECT id FROM tenants WHERE slug = 'demo'")).rows[0];
  if (t) { const n = await buildDemoLayouts(ownerDb, t.id); if (n) log(`floor plan drawn for ${n} site(s)`); }
} catch (e) { console.error(`[startup] could not draw the demo floor plan: ${(e as Error).message}`); }
