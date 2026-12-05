import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { Db } from "./db.js";

const dir = fileURLToPath(new URL("../migrations", import.meta.url));

/** Apply every migration not yet recorded, in filename order, each in its own transaction. Returns the names applied. */
export async function migrate(db: Db): Promise<string[]> {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(join(dir, f), "utf8");
    const tx = await db.connect();
    try {
      await tx.query("BEGIN");
      // Serialise concurrent runners: only one process migrates at a time.
      await tx.query("SELECT pg_advisory_xact_lock(727274)");
      if ((await tx.query("SELECT 1 FROM schema_migrations WHERE name = $1", [f])).rowCount) { await tx.query("ROLLBACK"); continue; }
      await tx.query(sql);
      await tx.query("INSERT INTO schema_migrations(name) VALUES ($1)", [f]);
      await tx.query("COMMIT");
      applied.push(f);
    } catch (e) {
      await tx.query("ROLLBACK").catch(() => undefined);
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
    } finally {
      tx.release();
    }
  }
  // Tables added by this run get row-level security and the runtime role's privileges (both idempotent).
  await db.query("SELECT apply_rls()");
  await db.query("SELECT apply_runtime_grants()");
  return applied;
}
