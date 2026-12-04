import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";

const db = createPool();
await migrate(db);
// Free test hosting has no shell, so a brand-new empty database can fill itself with demo data once. Never runs if any company exists.
const demoPassword = process.env.SEED_DEMO_PASSWORD;
if (demoPassword) {
  if (demoPassword.length < 12) { console.error("SEED_DEMO_PASSWORD must have 12+ characters."); process.exit(1); }
  const { seedDemo } = await import("./seed.js");
  if (!(await db.query("SELECT 1 FROM tenants LIMIT 1")).rowCount) { await seedDemo(db, { password: demoPassword }); console.log("Demo company created."); }
}
const app = buildApp(db, { logger: true });
await app.listen({ port: config.port, host: "0.0.0.0" });
