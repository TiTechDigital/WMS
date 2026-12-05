import type { Location, LocationType, WarehouseId, Zone } from "@/types";

/** Zones that racks drawn on the floor plan (and the large demo set) use, beyond the original demo zones. */
const KNOWN: Record<string, { name: string; type: LocationType; temperature?: string }> = {
  PA: { name: "Pick Annex", type: "pick-bin" },
  PH: { name: "Pallet Hall", type: "pallet" },
  BY: { name: "Bulk Yard", type: "bulk" },
  CR: { name: "Cold Room", type: "cold", temperature: "2–6 °C" },
};

/**
 * The zones to list for a warehouse: the known ones, plus any zone its locations belong to
 * (named after its code, typed like its first location), so no location sits in a zone nobody sees.
 */
export function zonesFor(base: Zone[], locations: Location[], warehouseId: WarehouseId): Zone[] {
  const have = new Set(base.map((z) => z.code));
  const extra: Zone[] = [];
  for (const l of locations) {
    if (!l.zone || have.has(l.zone)) continue;
    have.add(l.zone);
    const k = KNOWN[l.zone];
    extra.push({ id: `${warehouseId}-${l.zone}`, warehouseId, code: l.zone, name: k?.name ?? `Zone ${l.zone}`, type: k?.type ?? l.type, temperature: k?.temperature });
  }
  return [...base, ...extra];
}
