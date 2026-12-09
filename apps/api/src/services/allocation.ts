import type { Tx } from "../db.js";
import { audit } from "../audit.js";
import { HttpError } from "../errors.js";
import { emit, taskLines } from "./automation.js";
import { enforceWorkflows } from "./workflow.js";
import { reserve } from "./ledger.js";
import type { AppRole } from "@/lib/domain/permissions";

type Actor = { tenantId: string; id: string; role: AppRole };
export interface Taken { productId: string; inventoryId: string; locationId: string; quantity: number }

/** Size of an order as workflows see it. */
export async function orderFacts(tx: Tx, id: string) {
  const r = (await tx.query(
    `SELECT coalesce(sum(l.quantity),0)::int AS units, coalesce(sum(l.quantity * p.unit_price),0)::float AS value, count(*)::int AS lines, max(o.customer) AS customer, max(o.priority) AS priority
       FROM order_lines l JOIN products p ON p.id = l.product_id JOIN orders o ON o.id = l.order_id WHERE l.order_id = $1`, [id])).rows[0];
  return { units: r.units as number, value: Math.round(r.value * 100) / 100, lines: r.lines as number, customer: (r.customer ?? "") as string, priority: (r.priority ?? "normal") as string };
}

/**
 * Reserve stock for every line of a `new` order, earliest expiry first, and open its pick task. All lines or none.
 * `preferLocationId` takes stock from that location first (cross-docking: the goods that just arrived).
 * The caller has locked the order.
 */
export async function allocateOrder(tx: Tx, u: Actor, siteId: string, o: { id: string; number: string }, preferLocationId: string | null = null): Promise<{ reservations: number; taken: Taken[] }> {
  await enforceWorkflows(tx, u, "order.allocate", await orderFacts(tx, o.id), o.number);
  const shelf = (await tx.query("SELECT t.min_shelf_life_days AS d FROM orders o JOIN client_terms t ON t.tenant_id = o.tenant_id AND t.customer = o.customer WHERE o.id = $1", [o.id])).rows[0]?.d as number | undefined ?? 0;
  const lines = (await tx.query("SELECT id, product_id, quantity FROM order_lines WHERE order_id = $1 ORDER BY id", [o.id])).rows;
  const taken: Taken[] = [];
  let reservations = 0;
  for (const l of lines) {
    let left = l.quantity as number;
    const stock = (await tx.query(
      `SELECT id, location_id, total - reserved AS free FROM inventory
        WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 AND hold IS NULL AND total - reserved > 0
          AND ($4::int = 0 OR expires_at IS NULL OR expires_at >= now() + make_interval(days => $4::int))
        ORDER BY (location_id = $5::uuid) DESC, expires_at NULLS LAST, id FOR UPDATE`, [u.tenantId, siteId, l.product_id, shelf, preferLocationId])).rows;
    for (const s of stock) {
      if (left === 0) break;
      const take = Math.min(left, s.free);
      await reserve(tx, { tenantId: u.tenantId, inventoryId: s.id, quantity: take });
      await tx.query("INSERT INTO reservations(tenant_id, order_line_id, inventory_id, quantity) VALUES ($1,$2,$3,$4)", [u.tenantId, l.id, s.id, take]);
      taken.push({ productId: l.product_id, inventoryId: s.id, locationId: s.location_id, quantity: take });
      left -= take; reservations++;
    }
    if (left > 0) throw new HttpError(409, "insufficient_stock", `Short by ${left} units on one line; nothing was reserved.`);
  }
  await tx.query("UPDATE orders SET status = 'allocated' WHERE id = $1", [o.id]);
  const made = await tx.query("INSERT INTO pick_tasks(tenant_id, site_id, order_id, number) VALUES ($1,$2,$3,$4) ON CONFLICT (order_id) DO NOTHING RETURNING number", [u.tenantId, siteId, o.id, `PICK-${o.number}`]);
  if (made.rowCount) await emit(tx, u.tenantId, "pick_task.created", { task: made.rows[0].number, order: o.number, lines: await taskLines(tx, o.id) });
  await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "order.allocated", entity: o.number, details: { reservations } });
  return { reservations, taken };
}
