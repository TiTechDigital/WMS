import type { Tx } from "../db.js";

export interface CrossLine { productId: string; sku: string; quantity: number; fromIncoming: number }
export interface CrossMatch { orderId: string; number: string; customer: string; priority: string; createdAt: string; units: number; incomingUnits: number; lines: CrossLine[] }

const RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Free stock on the site per product: on hand, not on hold, not reserved. */
export async function freeStock(tx: Pick<Tx, "query">, tenantId: string, siteId: string, productIds: string[]): Promise<Map<string, number>> {
  const { rows } = await tx.query(
    "SELECT product_id, sum(total - reserved)::int AS free FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND product_id = ANY($3::uuid[]) AND hold IS NULL AND total - reserved > 0 GROUP BY product_id",
    [tenantId, siteId, productIds]);
  return new Map(rows.map((r) => [r.product_id as string, r.free as number]));
}

/**
 * Which waiting orders the incoming goods can complete. An order qualifies when every line can be covered by the
 * goods arriving plus stock that is already free (allocation is all lines or none), and at least one unit comes from
 * the arrival. Most urgent first, then oldest; each order takes its units from the arrival before the shelves, so
 * the same unit is never promised twice.
 */
export async function planCrossDock(tx: Pick<Tx, "query">, tenantId: string, siteId: string, incoming: Map<string, number>, opts: { alreadyInStock?: boolean; orderIds?: string[] } = {}): Promise<{ matches: CrossMatch[]; coveredUnits: number; incomingUnits: number }> {
  const ids = [...incoming.entries()].filter(([, q]) => q > 0).map(([p]) => p);
  const incomingUnits = ids.reduce((s, p) => s + incoming.get(p)!, 0);
  if (ids.length === 0) return { matches: [], coveredUnits: 0, incomingUnits };
  const orders = (await tx.query(
    `SELECT o.id, o.number, o.customer, o.priority, o.created_at AS "createdAt" FROM orders o
      WHERE o.tenant_id = $1 AND o.site_id = $2 AND o.status = 'new' AND ($4::uuid[] IS NULL OR o.id = ANY($4::uuid[]))
        AND EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.product_id = ANY($3::uuid[]))
      ORDER BY o.created_at, o.id LIMIT 1000`, [tenantId, siteId, ids, opts.orderIds ?? null])).rows;
  if (orders.length === 0) return { matches: [], coveredUnits: 0, incomingUnits };
  const lines = (await tx.query(
    "SELECT l.order_id, l.product_id, p.sku, l.quantity FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = ANY($1::uuid[]) ORDER BY l.order_id, p.sku", [orders.map((o) => o.id)])).rows;
  const byOrder = new Map<string, typeof lines>();
  for (const l of lines) (byOrder.get(l.order_id) ?? byOrder.set(l.order_id, []).get(l.order_id)!).push(l);
  const products = [...new Set(lines.map((l) => l.product_id as string))];
  const free = await freeStock(tx, tenantId, siteId, products);
  const shelf = new Map<string, number>();
  for (const p of products) shelf.set(p, Math.max(0, (free.get(p) ?? 0) - (opts.alreadyInStock ? incoming.get(p) ?? 0 : 0)));
  const arriving = new Map(incoming);

  orders.sort((a, b) => (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2));
  const matches: CrossMatch[] = [];
  for (const o of orders) {
    const ls = byOrder.get(o.id) ?? [];
    // Lines of the same product add up before they are checked.
    const need = new Map<string, number>();
    for (const l of ls) need.set(l.product_id, (need.get(l.product_id) ?? 0) + l.quantity);
    let ok = true, used = 0;
    for (const [p, q] of need) {
      const fromArrival = Math.min(q, arriving.get(p) ?? 0);
      if (fromArrival + (shelf.get(p) ?? 0) < q) { ok = false; break; }
      used += fromArrival;
    }
    if (!ok || used === 0) continue;
    const row: CrossMatch = { orderId: o.id, number: o.number, customer: o.customer, priority: o.priority, createdAt: new Date(o.createdAt).toISOString(), units: 0, incomingUnits: 0, lines: [] };
    for (const l of ls) {
      const fromIncoming = Math.min(l.quantity, arriving.get(l.product_id) ?? 0);
      arriving.set(l.product_id, (arriving.get(l.product_id) ?? 0) - fromIncoming);
      shelf.set(l.product_id, (shelf.get(l.product_id) ?? 0) - (l.quantity - fromIncoming));
      row.lines.push({ productId: l.product_id, sku: l.sku, quantity: l.quantity, fromIncoming });
      row.units += l.quantity; row.incomingUnits += fromIncoming;
    }
    matches.push(row);
  }
  return { matches, coveredUnits: matches.reduce((s, m) => s + m.incomingUnits, 0), incomingUnits };
}
