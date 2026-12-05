/** Resets the end-to-end database and loads the demo company. Run before the API starts for browser tests. */
import pg from "pg";
import { migrate } from "../src/migrate.js";
import { seedDemo } from "../src/seed.js";

const url = process.env.DATABASE_URL;
if (!url || !/e2e/.test(url)) throw new Error("Refusing to reset a database whose URL does not contain 'e2e'.");
const db = new pg.Pool({ connectionString: url, max: 2 });
await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await migrate(db);
console.log(await seedDemo(db, { password: process.env.SEED_PASSWORD ?? "demo-password-123" }));
// The assistant is off by default; the browser tests use the demo company with it switched on (and a scripted model, never a real one).
await db.query("INSERT INTO tenant_ai_settings(tenant_id, enabled) SELECT id, true FROM tenants WHERE slug = 'demo' ON CONFLICT (tenant_id) DO UPDATE SET enabled = true");
await db.end();
