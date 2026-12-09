import type { Tx } from "../db.js";
import { audit } from "../audit.js";
import { conflict, HttpError, notFound } from "../errors.js";

export interface NewTransfer {
  number: string; groupKey?: string; type: "internal" | "replenishment"; fromLocationId: string; toLocationId: string; reason: string;
  lines: { productId: string; quantity: number }[];
}

/** Records a transfer request (stock moves later, when it is completed). Call inside `withTx`. Shared by the transfers screen and the assistant, so both follow the same rules. */
export async function createTransfer(tx: Tx, u: { tenantId: string; id: string }, siteId: string, b: NewTransfer): Promise<string> {
  if (b.fromLocationId === b.toLocationId) throw new HttpError(422, "same_location", "The destination is the source location.");
  const n = (await tx.query("SELECT count(*)::int AS n FROM locations WHERE tenant_id = $1 AND site_id = $2 AND id = ANY($3::uuid[])", [u.tenantId, siteId, [b.fromLocationId, b.toLocationId]])).rows[0].n;
  if (n !== 2) throw notFound("Location");
  let t;
  try { t = await tx.query("INSERT INTO transfer_orders(tenant_id, site_id, number, type, from_location_id, to_location_id, reason, requested_by, group_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [u.tenantId, siteId, b.number, b.type, b.fromLocationId, b.toLocationId, b.reason, u.id, b.groupKey ?? null]); }
  catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "A transfer with that number already exists."); throw e; }
  for (const l of b.lines) {
    if (!(await tx.query("SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2", [l.productId, u.tenantId])).rowCount) throw notFound("Product");
    await tx.query("INSERT INTO transfer_lines(tenant_id, transfer_id, product_id, quantity) VALUES ($1,$2,$3,$4)", [u.tenantId, t.rows[0].id, l.productId, l.quantity]);
  }
  await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "transfer.requested", entity: b.number });
  return t.rows[0].id as string;
}
