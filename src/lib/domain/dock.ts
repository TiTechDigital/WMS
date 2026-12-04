import type { DockAppointment, InboundShipment, Order, Priority } from "@/types";

const t = (s: string) => new Date(s).getTime();
export const MAX_SLOT_MIN = 240;

export const overlaps = (a: Pick<DockAppointment, "start" | "end">, b: Pick<DockAppointment, "start" | "end">) => t(a.start) < t(b.end) && t(b.start) < t(a.end);

const live = (a: DockAppointment) => a.status === "scheduled" || a.status === "checked_in";

export function conflicts(existing: DockAppointment[], cand: Pick<DockAppointment, "id" | "warehouseId" | "door" | "start" | "end">): DockAppointment[] {
  return existing.filter((a) => live(a) && a.id !== cand.id && a.warehouseId === cand.warehouseId && a.door === cand.door && overlaps(a, cand));
}

export function validateAppointment(existing: DockAppointment[], cand: DockAppointment, doors: string[]): string[] {
  const errs: string[] = [];
  const mins = (t(cand.end) - t(cand.start)) / 60000;
  if (!Number.isFinite(mins) || mins <= 0) errs.push("End must be after start.");
  else if (mins > MAX_SLOT_MIN) errs.push(`Slots are limited to ${MAX_SLOT_MIN / 60} hours.`);
  if (!doors.includes(cand.door)) errs.push("Unknown dock door.");
  if (!cand.carrier.trim()) errs.push("Carrier is required.");
  const c = conflicts(existing, cand);
  if (c.length) errs.push(`Door ${cand.door} is already booked ${c[0].start.slice(11, 16)}–${c[0].end.slice(11, 16)} (${c[0].id}).`);
  return errs;
}

/** First door with no live booking in the window. */
export function suggestDoor(existing: DockAppointment[], doors: string[], warehouseId: string, start: string, end: string): string | null {
  return doors.find((d) => conflicts(existing, { id: "", warehouseId: warehouseId as DockAppointment["warehouseId"], door: d, start, end }).length === 0) ?? null;
}

const rank: Record<Priority, number> = { urgent: 4, high: 3, normal: 2, low: 1 };
export interface CrossDockMatch { asnId: string; orderId: string; productId: string; sku: string; quantity: number; priority: Priority }

/**
 * Cross-dock candidates: incoming quantity that can go straight to an order waiting on that SKU
 * (backordered lines). Most urgent, then earliest-requested orders are served first; no order gets more than it is short.
 */
export function crossDockMatches(inbound: InboundShipment[], orders: Order[]): CrossDockMatch[] {
  const incoming = new Map<string, { asn: string; left: number; sku: string }[]>();
  for (const s of inbound) {
    if (s.status === "completed") continue;
    for (const l of s.lines) {
      const left = l.expected - l.received;
      if (left > 0) incoming.set(l.productId, [...(incoming.get(l.productId) ?? []), { asn: s.id, left, sku: l.sku }]);
    }
  }
  const waiting = orders
    .filter((o) => o.backorder?.length && o.status !== "cancelled")
    .sort((a, b) => rank[b.priority] - rank[a.priority] || t(a.requestedShipAt) - t(b.requestedShipAt) || a.id.localeCompare(b.id));
  const out: CrossDockMatch[] = [];
  for (const o of waiting) {
    for (const b of o.backorder!) {
      let need = b.quantity;
      for (const src of incoming.get(b.productId) ?? []) {
        if (need <= 0) break;
        const n = Math.min(need, src.left);
        if (n <= 0) continue;
        src.left -= n;
        need -= n;
        out.push({ asnId: src.asn, orderId: o.id, productId: b.productId, sku: b.sku, quantity: n, priority: o.priority });
      }
    }
  }
  return out;
}

/** One-hour inbound bookings for ASNs that have not arrived, placed on the first free door. */
export function seedAppointments(inbound: InboundShipment[], doorsByWh: Record<string, string[]>): DockAppointment[] {
  const out: DockAppointment[] = [];
  const todo = inbound.filter((s) => s.status === "expected").sort((a, b) => t(a.expectedAt) - t(b.expectedAt) || a.id.localeCompare(b.id));
  for (const s of todo) {
    const start = new Date(t(s.expectedAt)).toISOString();
    const end = new Date(t(s.expectedAt) + 3600000).toISOString();
    const door = suggestDoor(out, doorsByWh[s.warehouseId] ?? [], s.warehouseId, start, end);
    if (!door || out.filter((a) => a.warehouseId === s.warehouseId).length >= 8) continue;
    out.push({ id: `APT-${String(1000 + out.length)}`, warehouseId: s.warehouseId, door, direction: "inbound", carrier: s.carrier, ref: s.id, start, end, status: "scheduled" });
  }
  return out;
}
