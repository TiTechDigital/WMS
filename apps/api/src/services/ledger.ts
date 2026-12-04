import type { Tx } from "../db.js";
import { conflict, HttpError, notFound } from "../errors.js";

export interface MovementInput {
  tenantId: string;
  siteId: string;
  productId: string;
  locationId: string;
  lot?: string;
  expiresAt?: Date | null;
  delta: number;
  reason: string;
  ref?: string;
  actorUserId?: string | null;
  /** Same key + same tenant = same movement: a retry returns the original result instead of posting twice. */
  idempotencyKey?: string;
}

export interface LedgerEntry { id: number; inventoryId: string; delta: number; balance: number; reason: string; ref: string | null; createdAt: Date }

const rowToEntry = (r: Record<string, unknown>): LedgerEntry => ({ id: r.id as number, inventoryId: r.inventory_id as string, delta: r.delta as number, balance: r.balance as number, reason: r.reason as string, ref: (r.ref as string | null) ?? null, createdAt: r.created_at as Date });

/**
 * The only way on-hand stock changes. Locks the stock row, checks the result is not negative, updates the
 * balance and appends the ledger entry in the same transaction. Call inside `withTx`.
 */
export async function postMovement(tx: Tx, m: MovementInput): Promise<{ entry: LedgerEntry; replayed: boolean }> {
  if (!Number.isInteger(m.delta) || m.delta === 0) throw new HttpError(422, "invalid_quantity", "The quantity change must be a non-zero whole number.");
  const lot = (m.lot ?? "").trim();

  if (m.idempotencyKey) {
    // Serialise retries of the same key, then look for an earlier result.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${m.tenantId}:${m.idempotencyKey}`]);
    const prev = await tx.query("SELECT * FROM ledger WHERE tenant_id = $1 AND idempotency_key = $2", [m.tenantId, m.idempotencyKey]);
    if (prev.rows[0]) {
      const p = prev.rows[0];
      if (p.product_id !== m.productId || p.location_id !== m.locationId || p.delta !== m.delta || p.lot !== lot) throw conflict("idempotency_mismatch", "This idempotency key was already used for a different movement.");
      return { entry: rowToEntry(p), replayed: true };
    }
  }

  // Make sure the row exists (only receipts may create it), then lock it.
  const loc = await tx.query("SELECT 1 FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [m.locationId, m.tenantId, m.siteId]);
  if (!loc.rowCount) throw notFound("Location");
  const prod = await tx.query("SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2", [m.productId, m.tenantId]);
  if (!prod.rowCount) throw notFound("Product");
  if (m.delta > 0) {
    await tx.query(
      `INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, expires_at) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (site_id, product_id, location_id, lot) DO NOTHING`,
      [m.tenantId, m.siteId, m.productId, m.locationId, lot, m.expiresAt ?? null]
    );
  }
  const inv = await tx.query("SELECT id, total FROM inventory WHERE site_id = $1 AND product_id = $2 AND location_id = $3 AND lot = $4 AND tenant_id = $5 FOR UPDATE", [m.siteId, m.productId, m.locationId, lot, m.tenantId]);
  const row = inv.rows[0];
  if (!row) throw new HttpError(409, "insufficient_stock", "There is no such stock to remove.");
  const balance = row.total + m.delta;
  if (balance < 0) throw new HttpError(409, "insufficient_stock", `Only ${row.total} on hand; cannot remove ${-m.delta}.`);
  try {
    await tx.query("UPDATE inventory SET total = $2, updated_at = now() WHERE id = $1", [row.id, balance]);
  } catch (e) {
    // The CHECK (reserved <= total) stops a removal that would strand reserved units.
    if ((e as { code?: string }).code === "23514") throw new HttpError(409, "stock_reserved", "Those units are reserved for orders.");
    throw e;
  }
  const led = await tx.query(
    `INSERT INTO ledger(tenant_id, site_id, inventory_id, product_id, location_id, lot, delta, balance, reason, ref, actor_user_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [m.tenantId, m.siteId, row.id, m.productId, m.locationId, lot, m.delta, balance, m.reason, m.ref ?? null, m.actorUserId ?? null, m.idempotencyKey ?? null]
  );
  return { entry: rowToEntry(led.rows[0]), replayed: false };
}

/** Reserve available units (total - reserved) of one stock row for an order. Fails if they are not free or the row is on hold. */
export async function reserve(tx: Tx, a: { tenantId: string; inventoryId: string; quantity: number }): Promise<void> {
  if (!Number.isInteger(a.quantity) || a.quantity <= 0) throw new HttpError(422, "invalid_quantity", "Quantity must be a positive whole number.");
  const r = await tx.query("SELECT total, reserved, hold FROM inventory WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [a.inventoryId, a.tenantId]);
  if (!r.rows[0]) throw notFound("Stock record");
  if (r.rows[0].hold) throw new HttpError(409, "stock_on_hold", "That stock is on hold.");
  const free = r.rows[0].total - r.rows[0].reserved;
  if (a.quantity > free) throw new HttpError(409, "insufficient_stock", `Only ${free} available; cannot reserve ${a.quantity}.`);
  await tx.query("UPDATE inventory SET reserved = reserved + $2, updated_at = now() WHERE id = $1", [a.inventoryId, a.quantity]);
}

export async function release(tx: Tx, a: { tenantId: string; inventoryId: string; quantity: number }): Promise<void> {
  const r = await tx.query("SELECT reserved FROM inventory WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [a.inventoryId, a.tenantId]);
  if (!r.rows[0]) throw notFound("Stock record");
  if (!Number.isInteger(a.quantity) || a.quantity <= 0 || a.quantity > r.rows[0].reserved) throw new HttpError(422, "invalid_quantity", "Cannot release more than is reserved.");
  await tx.query("UPDATE inventory SET reserved = reserved - $2, updated_at = now() WHERE id = $1", [a.inventoryId, a.quantity]);
}

/** Inventory rows whose balance differs from the sum of their ledger entries: must always be empty. */
export async function ledgerMismatches(tx: Pick<Tx, "query">, tenantId: string): Promise<{ id: string; total: number; ledger: number }[]> {
  const { rows } = await tx.query(
    `SELECT i.id, i.total, COALESCE(SUM(l.delta), 0)::int AS ledger
       FROM inventory i LEFT JOIN ledger l ON l.inventory_id = i.id
      WHERE i.tenant_id = $1 GROUP BY i.id HAVING i.total <> COALESCE(SUM(l.delta), 0)`,
    [tenantId]
  );
  return rows;
}
