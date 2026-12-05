import type { Customer, Invoice, InvoiceLine, Order, RateCard, Shipment } from "@/types";

export const DEFAULT_RATE_CARD: RateCard = { perPickLine: 0.45, perUnit: 0.12, perCarton: 0.85, freightMarkupPct: 8, taxPct: 0, minimumCharge: 25 };

export const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function validateRateCard(c: RateCard): string[] {
  const errs: string[] = [];
  for (const [k, v] of Object.entries(c)) if (!Number.isFinite(v) || v < 0) errs.push(`${k} must be zero or more.`);
  if (c.freightMarkupPct > 100) errs.push("freightMarkupPct must be at most 100.");
  if (c.taxPct > 50) errs.push("taxPct must be at most 50.");
  return errs;
}

/** Orders that shipped inside [from, to] (inclusive of the whole `to` day) for this customer and are not yet invoiced. */
export function billableOrders(orders: Order[], customerId: string, from: string, to: string, alreadyInvoiced: Set<string>): Order[] {
  const start = new Date(from).getTime();
  const end = new Date(to).getTime() + 86400000;
  return orders.filter((o) => o.customerId === customerId && o.shippedAt && !alreadyInvoiced.has(o.id) && new Date(o.shippedAt).getTime() >= start && new Date(o.shippedAt).getTime() < end && o.status !== "cancelled");
}

/** Goods held for a client over the days that were recorded: pallet positions and units, each summed over the days. */
export interface StorageUse { palletDays: number; unitDays: number; days: number }

export function buildInvoice(customer: Pick<Customer, "id" | "name">, orders: Order[], shipments: Shipment[], card: RateCard, from: string, to: string, id: string, now: string, storage?: StorageUse): Invoice | null {
  const storageDue = !!storage && ((card.storagePerPalletDay ?? 0) > 0 && storage.palletDays > 0 || (card.storagePerUnitDay ?? 0) > 0 && storage.unitDays > 0);
  if (orders.length === 0 && !storageDue) return null;
  const pickLines = orders.reduce((t, o) => t + o.lines.length, 0);
  const units = orders.reduce((t, o) => t + o.lines.reduce((s, l) => s + l.quantity, 0), 0);
  const cartons = orders.reduce((t, o) => t + Math.max(1, o.cartons), 0);
  const ids = new Set(orders.map((o) => o.id));
  const freight = shipments.filter((s) => ids.has(s.orderId) && s.status === "labelled").reduce((t, s) => t + s.cost, 0);
  const lines: InvoiceLine[] = [
    { description: "Order lines picked", quantity: pickLines, rate: card.perPickLine, amount: money(pickLines * card.perPickLine) },
    { description: "Units handled", quantity: units, rate: card.perUnit, amount: money(units * card.perUnit) },
    { description: "Cartons packed", quantity: cartons, rate: card.perCarton, amount: money(cartons * card.perCarton) },
  ];
  if (orders.length === 0) lines.length = 0; // a storage-only invoice has no handling lines
  if (storage && (card.storagePerPalletDay ?? 0) > 0 && storage.palletDays > 0) lines.push({ description: `Pallet positions stored (pallet-days, ${storage.days} days recorded)`, quantity: storage.palletDays, rate: card.storagePerPalletDay!, amount: money(storage.palletDays * card.storagePerPalletDay!) });
  if (storage && (card.storagePerUnitDay ?? 0) > 0 && storage.unitDays > 0) lines.push({ description: `Units stored (unit-days, ${storage.days} days recorded)`, quantity: storage.unitDays, rate: card.storagePerUnitDay!, amount: money(storage.unitDays * card.storagePerUnitDay!) });
  if (freight > 0) lines.push({ description: `Freight pass-through (+${card.freightMarkupPct}%)`, quantity: 1, rate: money(freight * (1 + card.freightMarkupPct / 100)), amount: money(freight * (1 + card.freightMarkupPct / 100)) });
  let subtotal = money(lines.reduce((t, l) => t + l.amount, 0));
  if (subtotal < card.minimumCharge) {
    lines.push({ description: "Minimum charge top-up", quantity: 1, rate: money(card.minimumCharge - subtotal), amount: money(card.minimumCharge - subtotal) });
    subtotal = money(card.minimumCharge);
  }
  const tax = money(subtotal * (card.taxPct / 100));
  return { id, customerId: customer.id, customerName: customer.name, from, to, lines, orderIds: [...ids], subtotal, tax, total: money(subtotal + tax), status: "issued", createdAt: now };
}

const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
export const invoiceCsv = (i: Invoice) =>
  ["Description,Quantity,Rate,Amount", ...i.lines.map((l) => [q(l.description), l.quantity, l.rate.toFixed(2), l.amount.toFixed(2)].join(",")), `Subtotal,,,${i.subtotal.toFixed(2)}`, `Tax,,,${i.tax.toFixed(2)}`, `Total,,,${i.total.toFixed(2)}`].join("\n");
