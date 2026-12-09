/** Resets the end-to-end database and loads the demo company. Run before the API starts for browser tests. */
import pg from "pg";
import { migrate } from "../src/migrate.js";
import { seedDemo } from "../src/seed.js";
import { hashPassword } from "../src/auth/password.js";
import { onboardTenant } from "../src/onboard.js";

const url = process.env.DATABASE_URL;
if (!url || !/e2e/.test(url)) throw new Error("Refusing to reset a database whose URL does not contain 'e2e'.");
const db = new pg.Pool({ connectionString: url, max: 2 });
await db.query(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    CREATE ROLE wms_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT wms_app TO %I', current_user);
END $$`);
await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
await migrate(db);
console.log(await seedDemo(db, { password: process.env.SEED_PASSWORD ?? "demo-password-123" }));
// The assistant is off by default; the browser tests use the demo company with it switched on (and a scripted model, never a real one).
await db.query("INSERT INTO tenant_ai_settings(tenant_id, enabled) SELECT id, true FROM tenants WHERE slug = 'demo' ON CONFLICT (tenant_id) DO UPDATE SET enabled = true");
// A customer-portal login for the browser tests (a client that owns whatever products the test assigns to it).
const pid = (await db.query("INSERT INTO users(tenant_id, email, name, role, password_hash, password_set, portal_customer) SELECT t.id, 'portal@demo.test', 'Portal Person', 'Viewer', $1, true, 'Portal Client' FROM tenants t WHERE t.slug = 'demo' RETURNING id", [await hashPassword(process.env.SEED_PASSWORD ?? "demo-password-123")])).rows[0].id;
await db.query("INSERT INTO user_sites(user_id, site_id) SELECT $1, s.id FROM sites s JOIN tenants t ON t.id = s.tenant_id WHERE t.slug = 'demo'", [pid]);
// A second company for the multi-company browser test: the same person works for both and links them.
await onboardTenant(db as never, { slug: "sister", name: "Sister Co", siteCode: "SIS-1", siteName: "Sister warehouse", adminEmail: "owner@sister.test", adminName: "Sister Owner", password: process.env.SEED_PASSWORD ?? "demo-password-123" });
await db.end();
