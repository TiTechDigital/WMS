import { listTenantIds, runAsTenant, type Db, type Tx } from "../db.js";

type Q = Pick<Db | Tx, "query">;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: string) => DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export interface AsOfRow { inventoryId: string; productId: string; sku: string; name: string; locationCode: string; lot: string; total: number; value: number }

/**
 * Stock at an exact moment. Starts from the latest snapshot that ended at or before it and adds the ledger entries since;
 * without a snapshot it sums the whole ledger. Both ways give the same answer (tested), the snapshot is only faster.
 */
export async function stockAsOf(db: Q, tenantId: string, siteId: string, at: Date, opts: { limit?: number; cursor?: string; q?: string; useSnapshots?: boolean } = {}) {
  const useSnap = opts.useSnapshots !== false;
  const base = useSnap ? (await db.query(`SELECT day::text AS day FROM snapshot_runs WHERE tenant_id = $1 AND site_id = $2 AND (day + 1)::timestamptz <= $3 ORDER BY day DESC LIMIT 1`, [tenantId, siteId, at])).rows[0]?.day as string | undefined : undefined;
  const from = base ? new Date(`${nextDay(base)}T00:00:00Z`) : null;
  const args: unknown[] = [tenantId, siteId, at, base ?? null, from];
  let where = "";
  if (opts.cursor) { args.push(opts.cursor); where += ` AND s.inventory_id > $${args.length}`; }
  if (opts.q) { args.push(opts.q.toLowerCase().replace(/[%_\\]/g, (c) => "\\" + c) + "%"); where += ` AND (lower(p.sku) LIKE $${args.length} OR lower(l.code) LIKE $${args.length})`; }
  const limit = opts.limit ? ` LIMIT ${opts.limit + 1}` : "";
  const { rows } = await db.query(
    `WITH moves AS (
        SELECT inventory_id, total::bigint AS d FROM stock_snapshots WHERE tenant_id = $1 AND site_id = $2 AND day = $4::date
        UNION ALL
        SELECT inventory_id, delta FROM ledger WHERE tenant_id = $1 AND site_id = $2 AND created_at < $3 AND ($5::timestamptz IS NULL OR created_at >= $5)
      ), sums AS (SELECT inventory_id, sum(d)::int AS total FROM moves GROUP BY inventory_id HAVING sum(d) <> 0)
      SELECT s.inventory_id AS "inventoryId", i.product_id AS "productId", p.sku, p.name, l.code AS "locationCode", i.lot, s.total, round(s.total * p.unit_cost, 2)::float8 AS value
        FROM sums s JOIN inventory i ON i.id = s.inventory_id JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id
       WHERE true ${where} ORDER BY s.inventory_id${limit}`, args);
  const more = opts.limit !== undefined && rows.length > opts.limit;
  const page = more ? rows.slice(0, opts.limit) : rows;
  return { rows: page as AsOfRow[], nextCursor: more ? (page[page.length - 1].inventoryId as string) : null, snapshotDay: base ?? null };
}

/** Units, value and SKU count at a moment, for the whole site. */
export async function valuationAsOf(db: Q, tenantId: string, siteId: string, at: Date) {
  const all = await stockAsOf(db, tenantId, siteId, at);
  const skus = new Set(all.rows.map((r) => r.productId));
  return { units: all.rows.reduce((s, r) => s + r.total, 0), value: Math.round(all.rows.reduce((s, r) => s + r.value, 0) * 100) / 100, skus: skus.size, positions: all.rows.length, snapshotDay: all.snapshotDay };
}

/** Record the end-of-day stock for one UTC day, replacing a snapshot already taken for it. */
export async function takeSnapshot(db: Db, tenantId: string, siteId: string, day: string): Promise<number> {
  const end = new Date(`${nextDay(day)}T00:00:00Z`);
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`snapshot:${tenantId}:${siteId}`]); // two API instances never write the same day at once
    await tx.query("DELETE FROM stock_snapshots WHERE tenant_id = $1 AND site_id = $2 AND day = $3", [tenantId, siteId, day]);
    const r = await tx.query(
      `WITH base AS (SELECT day FROM snapshot_runs WHERE tenant_id = $1 AND site_id = $2 AND day < $3::date ORDER BY day DESC LIMIT 1),
            moves AS (
              SELECT ss.inventory_id, ss.total::bigint AS d FROM stock_snapshots ss, base WHERE ss.tenant_id = $1 AND ss.site_id = $2 AND ss.day = base.day
              UNION ALL
              SELECT inventory_id, delta FROM ledger WHERE tenant_id = $1 AND site_id = $2 AND created_at < $4
                AND created_at >= coalesce((SELECT (day + 1)::timestamptz FROM base), '-infinity'::timestamptz)
            ), sums AS (SELECT inventory_id, sum(d)::int AS total FROM moves GROUP BY inventory_id HAVING sum(d) > 0)
       INSERT INTO stock_snapshots(tenant_id, site_id, day, inventory_id, product_id, location_id, lot, total, unit_cost, loc_type)
       SELECT $1, $2, $3::date, s.inventory_id, i.product_id, i.location_id, i.lot, s.total, p.unit_cost, l.type
         FROM sums s JOIN inventory i ON i.id = s.inventory_id JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id`, [tenantId, siteId, day, end]);
    await tx.query(`INSERT INTO snapshot_runs(tenant_id, site_id, day, rows) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, site_id, day) DO UPDATE SET rows = $4, taken_at = now()`, [tenantId, siteId, day, r.rowCount ?? 0]);
    await tx.query("COMMIT");
    return r.rowCount ?? 0;
  } catch (e) {
    await tx.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    tx.release();
  }
}

/** Take every missing end-of-day snapshot up to yesterday (UTC), oldest first, looking back at most `lookback` days. */
export async function catchUpSnapshots(db: Db, now = new Date(), lookback = 45): Promise<number> {
  const today = now.toISOString().slice(0, 10);
  let made = 0;
  const sites: { id: string; tenant_id: string }[] = [];
  for (const t of await listTenantIds(db)) sites.push(...((await runAsTenant(t, () => db.query("SELECT id, tenant_id FROM sites"))).rows as { id: string; tenant_id: string }[]));
  for (const s of sites) await runAsTenant(s.tenant_id, async () => {
    const first = (await db.query("SELECT min(created_at)::date::text AS d FROM ledger WHERE tenant_id = $1 AND site_id = $2", [s.tenant_id, s.id])).rows[0]?.d as string | null;
    if (!first) return;
    const have = new Set((await db.query("SELECT day::text AS d FROM snapshot_runs WHERE tenant_id = $1 AND site_id = $2", [s.tenant_id, s.id])).rows.map((r) => r.d as string));
    const earliest = new Date(Math.max(Date.parse(`${first}T00:00:00Z`), Date.parse(`${today}T00:00:00Z`) - lookback * 86_400_000)).toISOString().slice(0, 10);
    for (let d = earliest; d < today; d = nextDay(d)) {
      if (have.has(d)) continue;
      await takeSnapshot(db, s.tenant_id, s.id, d);
      made++;
    }
  });
  return made;
}
