import type { InventoryRecord } from "@/types";

/** First expired, first out. Stock that can still be handed out, soonest expiry first; stock without an expiry date comes last. */
export function byExpiry<T extends Pick<InventoryRecord, "expiresAt">>(recs: T[]): T[] {
  return [...recs].sort((a, b) => (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999"));
}

const usable = (r: InventoryRecord, now: number) => r.available > 0 && (!r.hold || r.hold === "available") && (!r.expiresAt || new Date(r.expiresAt).getTime() >= now);

/**
 * Checks a chosen record, or just an expiry date read from a barcode, against the rest of the stock of the same product.
 * Returns the older stock that should go first, or null when the choice is fine (or nothing is older).
 */
export function olderStock(chosenExpiry: string | undefined, productId: string, inventory: InventoryRecord[], now = Date.now()): InventoryRecord | null {
  if (!chosenExpiry) return null;
  const day = (s: string) => s.slice(0, 10);
  const older = byExpiry(inventory.filter((r) => r.productId === productId && r.expiresAt && usable(r, now) && day(r.expiresAt) < day(chosenExpiry)));
  return older[0] ?? null;
}
