import type { SerialStatus, SerialUnit } from "@/types";

const PATTERN = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
export const MAX_BATCH = 500;

/** Split pasted or scanned text into unique, validated serials. Invalid ones come back with the reason. */
export function parseSerials(text: string): { serials: string[]; errors: string[] } {
  const raw = text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const seen = new Set<string>();
  const serials: string[] = [];
  const errors: string[] = [];
  for (const s of raw) {
    if (!PATTERN.test(s)) errors.push(`${s}: use 3–40 letters, digits or dashes.`);
    else if (seen.has(s)) errors.push(`${s}: repeated in this list.`);
    else { seen.add(s); serials.push(s); }
  }
  if (serials.length > MAX_BATCH) errors.push(`At most ${MAX_BATCH} serials per batch.`);
  return { serials, errors };
}

const NEXT: Record<SerialStatus, SerialStatus[]> = {
  in_stock: ["shipped", "scrapped"],
  shipped: ["returned"],
  returned: ["in_stock", "scrapped"],
  scrapped: [],
};
export const canTransition = (from: SerialStatus, to: SerialStatus) => NEXT[from].includes(to);

/** In-stock serials of a product at a site can never exceed the units on hand there. */
export const serialCapacity = (units: SerialUnit[], warehouseId: string, productId: string, onHand: number) =>
  Math.max(0, onHand - units.filter((u) => u.warehouseId === warehouseId && u.productId === productId && u.status === "in_stock").length);
