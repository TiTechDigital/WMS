import { createHash } from "node:crypto";
import { listTenantIds, runAsTenant, withTx, type Db } from "../db.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const GENESIS = "0".repeat(64);
/** Rows younger than this are left for the next run, so a transaction that is still committing cannot land inside a sealed range. */
export const MIN_AGE_SECONDS = 300;

interface Row { id: number; user_id: string | null; action: string; entity: string | null; details: string; at: string }

/** The exact text hashed for a row: every field, in a fixed order, with the timestamp to the microsecond in UTC. */
export const rowText = (tenantId: string, r: Row) => [r.id, tenantId, r.user_id ?? "", r.action, r.entity ?? "", r.details, r.at].join("\u001f");
const SELECT_ROWS = `SELECT id, user_id, action, entity, details::text AS details, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS at FROM audit_log`;

export const sealHash = (prev: string, from: number, to: number, rows: Row[], tenantId: string) =>
  sha([prev, from, to, rows.length, sha(rows.map((r) => sha(rowText(tenantId, r))).join(""))].join("|"));

/** Seals the audit rows of one company that are old enough and not yet sealed. Returns the number of rows sealed. Safe to run from several instances at once. */
async function sealTenant(db: Db, tenantId: string, minAge: number, maxRows: number): Promise<number> {
  return withTx(db, async (tx) => {
    // One sealer per company at a time; another instance simply skips.
    if (!(await tx.query("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok", [`audit-seal:${tenantId}`])).rows[0].ok) return 0;
    const last = (await tx.query("SELECT to_id, seal_hash FROM audit_seals WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1", [tenantId])).rows[0];
    const rows = (await tx.query(`${SELECT_ROWS} WHERE tenant_id = $1 AND id > $2 AND created_at < now() - make_interval(secs => $3) ORDER BY id LIMIT $4`, [tenantId, last?.to_id ?? 0, minAge, maxRows])).rows as Row[];
    if (!rows.length) return 0;
    const from = rows[0].id, to = rows[rows.length - 1].id, prev = last?.seal_hash ?? GENESIS;
    await tx.query("INSERT INTO audit_seals(tenant_id, from_id, to_id, row_count, prev_hash, seal_hash) VALUES ($1,$2,$3,$4,$5,$6)", [tenantId, from, to, rows.length, prev, sealHash(prev, from, to, rows, tenantId)]);
    return rows.length;
  });
}

/** Seals every company's new audit rows. Runs from a timer in the API; `minAgeSeconds: 0` is for tests. */
export async function sealAudit(db: Db, opts: { minAgeSeconds?: number; maxRows?: number } = {}): Promise<number> {
  let n = 0;
  for (const t of await listTenantIds(db)) n += await runAsTenant(t, async () => {
    let total = 0, got = 0;
    do { got = await sealTenant(db, t, opts.minAgeSeconds ?? MIN_AGE_SECONDS, opts.maxRows ?? 5000); total += got; } while (got === (opts.maxRows ?? 5000));
    return total;
  });
  return n;
}

export interface AuditProblem { tenantId: string; sealId?: number; kind: "row_changed_or_missing" | "chain_broken" | "seal_changed" | "rows_inserted_into_sealed_range"; detail: string }
export interface AuditReport { ok: boolean; tenants: number; seals: number; rowsChecked: number; unsealedRows: number; problems: AuditProblem[] }

/** Recomputes every seal from the rows and checks the chain. Reads only. */
export async function verifyAudit(db: Db, onlyTenant?: string): Promise<AuditReport> {
  const report: AuditReport = { ok: true, tenants: 0, seals: 0, rowsChecked: 0, unsealedRows: 0, problems: [] };
  for (const t of onlyTenant ? [onlyTenant] : await listTenantIds(db)) await runAsTenant(t, async () => {
    report.tenants++;
    const seals = (await db.query("SELECT id, from_id, to_id, row_count, prev_hash, seal_hash FROM audit_seals WHERE tenant_id = $1 ORDER BY id", [t])).rows;
    let prev = GENESIS, lastTo = 0;
    for (const s of seals) {
      report.seals++;
      const rows = (await db.query(`${SELECT_ROWS} WHERE tenant_id = $1 AND id BETWEEN $2 AND $3 ORDER BY id`, [t, s.from_id, s.to_id])).rows as Row[];
      report.rowsChecked += rows.length;
      const add = (kind: AuditProblem["kind"], detail: string) => { report.ok = false; report.problems.push({ tenantId: t, sealId: Number(s.id), kind, detail }); };
      if (s.prev_hash !== prev || Number(s.from_id) <= lastTo) add("chain_broken", `seal ${s.id} does not follow the previous seal (a seal was removed or reordered)`);
      if (rows.length > s.row_count) add("rows_inserted_into_sealed_range", `${rows.length - s.row_count} row(s) exist inside ids ${s.from_id}–${s.to_id} that were not there when it was sealed`);
      else if (sealHash(s.prev_hash, Number(s.from_id), Number(s.to_id), rows, t) !== s.seal_hash) add("row_changed_or_missing", `rows ${s.from_id}–${s.to_id} no longer match the seal (${rows.length} of ${s.row_count} rows present)`);
      prev = s.seal_hash; lastTo = Number(s.to_id);
    }
    report.unsealedRows += Number((await db.query("SELECT count(*) AS n FROM audit_log WHERE tenant_id = $1 AND id > $2", [t, lastTo])).rows[0].n);
  });
  return report;
}
