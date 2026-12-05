// Recomputes the tamper-evident chain over the audit log and prints a report. Exit code 1 when anything does not match.
// Usage (read-only): DATABASE_URL=<owner url> npx tsx scripts/verify-audit.ts [--seal]
// --seal first seals rows that are old enough. Keep the printed "head" hash somewhere outside the database (a ticket, a vault):
// it is the anchor that makes removal of the newest seals detectable.
import { createPool } from "../src/db.js";
import { sealAudit, verifyAudit } from "../src/services/audit-seal.js";

const db = createPool();
try {
  if (process.argv.includes("--seal")) console.log(`sealed ${await sealAudit(db)} row(s)`);
  const r = await verifyAudit(db);
  const heads = (await db.query("SELECT tenant_id, max(id) AS last_seal, (array_agg(seal_hash ORDER BY id DESC))[1] AS head FROM audit_seals GROUP BY tenant_id")).rows;
  console.log(JSON.stringify({ ...r, heads }, null, 2));
  process.exitCode = r.ok ? 0 : 1;
} finally { await db.end(); }
