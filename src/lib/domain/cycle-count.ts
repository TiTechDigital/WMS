import type { CycleCount, CycleCountLine, InventoryRecord, Location, Product } from "@/types";

export interface CountScope {
  /** Zone code, e.g. "A". Omit for explicit location codes. */
  zone?: string;
  locationCodes?: string[];
  /** Cap on lines so a count stays a one-shift job. */
  limit?: number;
}

/** Zone letter of a location code such as ATL-A-01-03-B-02. */
export const zoneOf = (locationCode: string) => locationCode.split("-")[1] ?? "";

/** Snapshot the system quantities to count. Records with no stock are skipped. */
export function buildCountLines(inventory: InventoryRecord[], products: Product[], scope: CountScope): CycleCountLine[] {
  const cost = new Map(products.map((p) => [p.id, p.unitCost]));
  const codes = scope.locationCodes ? new Set(scope.locationCodes) : null;
  return inventory
    .filter((r) => r.total > 0 && (codes ? codes.has(r.locationCode) : scope.zone ? zoneOf(r.locationCode) === scope.zone : true))
    .sort((a, b) => a.locationCode.localeCompare(b.locationCode) || a.sku.localeCompare(b.sku))
    .slice(0, scope.limit ?? 40)
    .map((r) => ({
      inventoryId: r.id,
      productId: r.productId,
      sku: r.sku,
      productName: r.productName,
      locationCode: r.locationCode,
      expected: r.total,
      unitCost: cost.get(r.productId) ?? 0,
    }));
}

export const lineVariance = (l: CycleCountLine) => (l.counted === undefined ? 0 : l.counted - l.expected);
export const lineValueImpact = (l: CycleCountLine) => Number((lineVariance(l) * l.unitCost).toFixed(2));

export const countedLines = (c: CycleCount) => c.lines.filter((l) => l.counted !== undefined).length;
export const isCountComplete = (c: CycleCount) => c.lines.length > 0 && countedLines(c) === c.lines.length;
export const varianceLines = (c: CycleCount) => c.lines.filter((l) => lineVariance(l) !== 0);

export function countSummary(c: CycleCount) {
  const variances = varianceLines(c);
  const expected = c.lines.reduce((s, l) => s + l.expected, 0);
  const absVariance = variances.reduce((s, l) => s + Math.abs(lineVariance(l)), 0);
  return {
    lines: c.lines.length,
    counted: countedLines(c),
    variances: variances.length,
    netUnits: variances.reduce((s, l) => s + lineVariance(l), 0),
    netValue: Number(variances.reduce((s, l) => s + lineValueImpact(l), 0).toFixed(2)),
    /** Inventory record accuracy: 1 − absolute variance / expected units. */
    accuracy: expected === 0 ? 1 : Math.max(0, 1 - absVariance / expected),
  };
}

/** Locations that have gone longest without a count: the natural candidates for the next cycle. */
export function staleLocations(locations: Location[], now: Date, olderThanDays = 90) {
  const cutoff = now.getTime() - olderThanDays * 86400000;
  return locations.filter((l) => l.occupied > 0 && new Date(l.lastCountedAt).getTime() < cutoff).sort((a, b) => a.lastCountedAt.localeCompare(b.lastCountedAt));
}
