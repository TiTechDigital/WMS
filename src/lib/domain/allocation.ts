import type { InventoryRecord, Location, Order, OrderLine, Reservation, WmsRules } from "@/types";
import { daysToExpiry, isSellable } from "./expiry";

export interface LineAllocation {
  productId: string;
  sku: string;
  requested: number;
  allocated: number;
  short: number;
  reservations: Reservation[];
}

export interface AllocationResult {
  lines: LineAllocation[];
  reservations: Reservation[];
  /** No unit could be allocated for any line. */
  nothing: boolean;
  /** Every line fully covered. */
  complete: boolean;
  /** allowPartial is off and something is short: nothing is reserved. */
  blocked: boolean;
}

const locOk = (l?: Location) => !l || l.status === "active" || l.status === "reserved";

/**
 * Reserve stock for an order.
 *  - Only sellable stock counts: no hold, not expired, enough shelf life left, location usable.
 *  - FEFO takes the earliest expiry first (no-expiry stock last); FIFO takes the oldest lot.
 *  - Ties prefer pick-face locations, then the smallest quantity, so partial pallets are emptied first.
 *  - Quantities already reserved by earlier lines of the same order are respected.
 */
export function allocateOrder(order: Pick<Order, "warehouseId" | "lines">, inventory: InventoryRecord[], locations: Location[], rules: WmsRules["allocation"], now: Date): AllocationResult {
  const locByCode = new Map(locations.filter((l) => l.warehouseId === order.warehouseId).map((l) => [l.code, l]));
  const taken = new Map<string, number>();
  const lines: LineAllocation[] = [];

  const merged = new Map<string, OrderLine>();
  for (const l of order.lines) {
    const cur = merged.get(l.productId);
    merged.set(l.productId, cur ? { ...cur, quantity: cur.quantity + l.quantity } : { ...l });
  }

  for (const l of merged.values()) {
    const pool = inventory
      .filter((r) => r.warehouseId === order.warehouseId && r.productId === l.productId && isSellable(r, now, rules.minShelfLifeDays) && locOk(locByCode.get(r.locationCode)))
      .map((r) => ({ r, free: r.total - r.reserved }))
      .filter((x) => x.free > 0)
      .sort((a, b) => {
        const ea = daysToExpiry(a.r, now);
        const eb = daysToExpiry(b.r, now);
        const key =
          rules.strategy === "FEFO" ? (ea ?? Infinity) - (eb ?? Infinity) || 0 : a.r.lot.localeCompare(b.r.lot);
        if (key) return key;
        const pa = rules.preferPickFace && locByCode.get(a.r.locationCode)?.type === "pick-bin" ? 0 : 1;
        const pb = rules.preferPickFace && locByCode.get(b.r.locationCode)?.type === "pick-bin" ? 0 : 1;
        return pa - pb || a.free - b.free || a.r.locationCode.localeCompare(b.r.locationCode);
      });

    let need = l.quantity;
    const reservations: Reservation[] = [];
    for (const { r, free } of pool) {
      if (need <= 0) break;
      const avail = free - (taken.get(r.id) ?? 0);
      if (avail <= 0) continue;
      const q = Math.min(avail, need);
      taken.set(r.id, (taken.get(r.id) ?? 0) + q);
      reservations.push({ inventoryId: r.id, productId: r.productId, sku: r.sku, locationCode: r.locationCode, lot: r.lot, expiresAt: r.expiresAt, quantity: q });
      need -= q;
    }
    const allocated = l.quantity - need;
    lines.push({ productId: l.productId, sku: l.sku, requested: l.quantity, allocated, short: need, reservations });
  }

  const anyShort = lines.some((x) => x.short > 0);
  const blocked = anyShort && !rules.allowPartial;
  const final = blocked ? lines.map((x) => ({ ...x, allocated: 0, reservations: [] })) : lines;
  return {
    lines: final,
    reservations: final.flatMap((x) => x.reservations),
    nothing: final.every((x) => x.allocated === 0),
    complete: !anyShort,
    blocked,
  };
}

/** Apply (sign = 1) or release (sign = -1) reservations on inventory records. */
export function applyReservations(inventory: InventoryRecord[], reservations: Reservation[], sign: 1 | -1): InventoryRecord[] {
  const by = new Map<string, number>();
  reservations.forEach((r) => by.set(r.inventoryId, (by.get(r.inventoryId) ?? 0) + r.quantity));
  return inventory.map((r) => {
    const q = by.get(r.id);
    if (!q) return r;
    const reserved = Math.max(0, r.reserved + sign * q);
    return { ...r, reserved, available: Math.max(0, r.total - reserved) };
  });
}

/** Ship reserved stock: removes it from on-hand and from the reservation. */
export function consumeReservations(inventory: InventoryRecord[], reservations: Reservation[]): InventoryRecord[] {
  const by = new Map<string, number>();
  reservations.forEach((r) => by.set(r.inventoryId, (by.get(r.inventoryId) ?? 0) + r.quantity));
  return inventory.map((r) => {
    const q = by.get(r.id);
    if (!q) return r;
    const total = Math.max(0, r.total - q);
    const reserved = Math.max(0, r.reserved - q);
    return { ...r, total, reserved, available: Math.max(0, total - reserved) };
  });
}
