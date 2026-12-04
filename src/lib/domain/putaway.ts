import type { InventoryRecord, Location, LocationType, Product, StorageCondition } from "@/types";

/** Which location types can hold a product with a given storage condition. */
const TYPES_FOR: Record<StorageCondition, LocationType[]> = {
  ambient: ["pick-bin", "pallet", "bulk"],
  chilled: ["cold"],
  hazmat: ["bulk", "pallet"],
  "high-value": ["pick-bin", "pallet"],
};

export interface PutawaySuggestion {
  location: Location;
  free: number;
  score: number;
  reasons: string[];
}

/**
 * Rank storage locations for `quantity` units of `product`.
 * Rules, in priority order: (1) only active locations of a compatible type with enough free
 * capacity; (2) prefer consolidating into a location that already holds the SKU; (3) prefer
 * the zone where the SKU already lives; (4) prefer the tightest fit so large slots stay free.
 */
export function suggestPutaway(product: Product, quantity: number, locations: Location[], inventory: InventoryRecord[], limit = 3): PutawaySuggestion[] {
  const types = TYPES_FOR[product.storage];
  const held = inventory.filter((r) => r.productId === product.id);
  const heldCodes = new Set(held.map((r) => r.locationCode));
  const heldZones = new Set(held.map((r) => r.locationCode.split("-")[1]));

  return locations
    .filter((l) => l.status === "active" && types.includes(l.type) && l.capacity - l.occupied >= quantity)
    .map((location) => {
      const free = location.capacity - location.occupied;
      const reasons: string[] = [];
      let score = 0;
      if (heldCodes.has(location.code)) {
        score += 100;
        reasons.push("Already holds this SKU");
      } else if (heldZones.has(location.zone)) {
        score += 40;
        reasons.push(`Same zone as existing stock (${location.zone})`);
      }
      score += Math.round(30 * (1 - (free - quantity) / location.capacity));
      reasons.push(`${free} units free`);
      return { location, free, score, reasons };
    })
    .sort((a, b) => b.score - a.score || a.location.code.localeCompare(b.location.code))
    .slice(0, limit);
}
