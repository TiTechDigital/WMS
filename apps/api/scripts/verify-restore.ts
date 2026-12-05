// Checks a restored database (used by restore-verify.sh): every table's row count, ledger against stock for every company, the audit chain,
// RLS still on, the migrations that were applied. Prints JSON; exit code 1 on any failure. Read-only.
import { readdirSync } from "node:fs";
import { createPool } from "../src/db.js";
import { ledgerMismatches } from "../src/services/ledger.js";
import { verifyAudit } from "../src/services/audit-seal.js";

const db = createPool();
try {
  const problems: string[] = [];
  const tables = (await db.query("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1")).rows.map((r) => r.relname as string);
  const counts: Record<string, number> = {};
  for (const t of tables) counts[t] = Number((await db.query(`SELECT count(*) AS n FROM "${t}"`)).rows[0].n);
  const files = readdirSync(new URL("../migrations", import.meta.url)).filter((f) => f.endsWith(".sql")).length;
  const applied = counts.schema_migrations ?? 0;
  if (applied < 1) problems.push("schema_migrations is empty");
  if (applied > files) problems.push(`backup has ${applied} migrations but this code knows ${files}`);
  const noRls = (await db.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' AND NOT c.relrowsecurity")).rows.map((r) => r.relname);
  if (noRls.length) problems.push(`row-level security is off on: ${noRls.join(", ")}`);
  let mismatches = 0;
  for (const t of (await db.query("SELECT id FROM tenants")).rows) mismatches += (await ledgerMismatches(db, t.id)).length;
  if (mismatches) problems.push(`${mismatches} stock position(s) differ from the ledger`);
  // A backup taken before the audit chain existed has no seals table: nothing to verify, and say so.
  const audit = (await db.query("SELECT to_regclass('public.audit_seals') AS t")).rows[0].t ? await verifyAudit(db) : { ok: true, skipped: "backup predates audit sealing" };
  if (!audit.ok) problems.push(`audit chain: ${audit.problems.length} problem(s)`);
  console.log(JSON.stringify({ ok: problems.length === 0, problems, tables: tables.length, counts, migrationsApplied: applied, migrationFilesKnown: files, ledgerMismatches: mismatches, audit }, null, 2));
  process.exitCode = problems.length ? 1 : 0;
} finally { await db.end(); }
