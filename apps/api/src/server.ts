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
const app = buildApp(db, { logger: true, automationWorker: true, snapshotWorker: true });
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
// Optional: a real Admin account on the demo company, so password reset and other emails reach a real inbox.
const adminEmail = process.env.SEED_ADMIN_EMAIL;
if (adminEmail && demoPassword) {
  try {
    const { ensureAdmin } = await import("./seed.js");
    if (await ensureAdmin(db, { email: adminEmail, password: demoPassword })) log(`Admin account created for ${adminEmail}`);
  } catch (e) { console.error(`[startup] could not create the admin account: ${(e as Error).message}`); }
}
// Optional: a year of believable activity (large catalog, stock, deliveries, thousands of orders). Runs once; safe to leave switched on.
if (process.env.SEED_BIG === "1") {
  try {
    const { seedBig } = await import("./seed-big.js");
    log("loading the large demo data set");
    const r = await seedBig(db, { products: Number(process.env.SEED_BIG_PRODUCTS) || undefined, orders: Number(process.env.SEED_BIG_ORDERS) || undefined });
    log(r.skipped ? "large demo data set already loaded" : `large demo data set loaded: ${JSON.stringify(r)}`);
  } catch (e) { console.error(`[startup] large demo data set failed: ${(e as Error).message}`); }
}
// Companies created before floor plans existed get the plan their location names describe (once; nothing happens if they already have one).
try {
  const { buildDemoLayouts } = await import("./services/demo-layout.js");
  const t = (await db.query("SELECT id FROM tenants WHERE slug = 'demo'")).rows[0];
  if (t) { const n = await buildDemoLayouts(db, t.id); if (n) log(`floor plan drawn for ${n} site(s)`); }
} catch (e) { console.error(`[startup] could not draw the demo floor plan: ${(e as Error).message}`); }
