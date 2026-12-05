import { csvCell, csvQuoted } from "@/lib/csv-safe";
import type { InboundShipment, InventoryRecord, Order } from "@/types";

export interface LotTrace {
  lot: string;
  skus: string[];
  received: { asnId: string; supplier: string; sku: string; quantity: number; at?: string }[];
  onHand: { inventoryId: string; sku: string; locationCode: string; quantity: number; hold?: string; expiresAt?: string }[];
  dispatched: { orderId: string; customerId: string; customer: string; sku: string; quantity: number; status: string; shippedAt?: string }[];
  customers: { customerId: string; customer: string; units: number }[];
  totals: { received: number; onHand: number; dispatched: number; inProcess: number };
}

const SHIPPED = new Set(["shipped", "delivered"]);
const IN_PROCESS = new Set(["picking", "packing", "ready_to_ship"]);

/** Everything the system knows about one lot: where it came from, where it is, and who received it. */
export function traceLot(lot: string, d: { inventory: InventoryRecord[]; inbound: InboundShipment[]; orders: Order[] }): LotTrace {
  const key = lot.trim().toUpperCase();
  const received = d.inbound.flatMap((s) => s.lines.filter((l) => l.lot?.toUpperCase() === key && l.received > 0).map((l) => ({ asnId: s.id, supplier: s.supplierName, sku: l.sku, quantity: l.received - l.damaged, at: s.completedAt ?? s.arrivedAt })));
  const onHand = d.inventory.filter((r) => r.lot.toUpperCase() === key && r.total > 0).map((r) => ({ inventoryId: r.id, sku: r.sku, locationCode: r.locationCode, quantity: r.total, hold: r.hold, expiresAt: r.expiresAt }));
  const lines = d.orders.filter((o) => o.status !== "cancelled").flatMap((o) => o.lines.filter((l) => l.lot?.toUpperCase() === key).map((l) => ({ o, l })));
  const dispatched = lines.map(({ o, l }) => ({ orderId: o.id, customerId: o.customerId, customer: o.customerName, sku: l.sku, quantity: l.quantity, status: o.status, shippedAt: o.shippedAt }));
  const byCustomer = new Map<string, { customerId: string; customer: string; units: number }>();
  for (const x of dispatched.filter((y) => SHIPPED.has(y.status))) {
    const c = byCustomer.get(x.customerId) ?? { customerId: x.customerId, customer: x.customer, units: 0 };
    c.units += x.quantity;
    byCustomer.set(x.customerId, c);
  }
  const skus = [...new Set([...received.map((r) => r.sku), ...onHand.map((r) => r.sku), ...dispatched.map((r) => r.sku)])];
  return {
    lot: key, skus, received, onHand, dispatched,
    customers: [...byCustomer.values()].sort((a, b) => b.units - a.units || a.customer.localeCompare(b.customer)),
    totals: {
      received: received.reduce((t, r) => t + r.quantity, 0),
      onHand: onHand.reduce((t, r) => t + r.quantity, 0),
      dispatched: dispatched.filter((x) => SHIPPED.has(x.status)).reduce((t, x) => t + x.quantity, 0),
      inProcess: dispatched.filter((x) => IN_PROCESS.has(x.status)).reduce((t, x) => t + x.quantity, 0),
    },
  };
}

export const knownLots = (inventory: InventoryRecord[]) => [...new Set(inventory.map((r) => r.lot))].sort();

const q = csvQuoted;
export const recallCsv = (t: LotTrace) =>
  ["Order,Customer,SKU,Quantity,Status,Shipped", ...t.dispatched.map((x) => [csvCell(x.orderId), q(x.customer), csvCell(x.sku), x.quantity, csvCell(x.status), x.shippedAt ?? ""].join(","))].join("\n");
