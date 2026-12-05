import pg from "pg";
import { migrate } from "../src/migrate.js";

/** Start every run from an empty schema so migrations are tested from scratch. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_test";
  const db = new pg.Pool({ connectionString: url, max: 2 });
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  // The restricted runtime role. Created here when the test user may (CI); locally it is created once by a superuser (see deployment guide).
  await db.query("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN CREATE ROLE wms_app NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$").catch(() => undefined);
  await db.query("DO $$ BEGIN EXECUTE format('GRANT wms_app TO %I', current_user); EXCEPTION WHEN OTHERS THEN NULL; END $$").catch(() => undefined);
  await migrate(db);
  await db.end();
}
