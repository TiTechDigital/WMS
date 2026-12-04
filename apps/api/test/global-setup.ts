import pg from "pg";
import { migrate } from "../src/migrate.js";

/** Start every run from an empty schema so migrations are tested from scratch. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_test";
  const db = new pg.Pool({ connectionString: url, max: 2 });
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
  await db.end();
}
