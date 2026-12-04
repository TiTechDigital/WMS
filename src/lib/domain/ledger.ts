import type { InventoryRecord, LedgerEntry } from "@/types";

export interface StockChange { inventoryId: string; warehouseId: InventoryRecord["warehouseId"]; sku: string; lot: string; locationCode: string; delta: number; balance: number }

/** On-hand changes between two inventory snapshots: changed totals, new records and removed records. */
export function diffInventory(prev: InventoryRecord[], next: InventoryRecord[]): StockChange[] {
  const before = new Map(prev.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const out: StockChange[] = [];
  for (const r of next) {
    seen.add(r.id);
    const delta = r.total - (before.get(r.id)?.total ?? 0);
    if (delta !== 0) out.push({ inventoryId: r.id, warehouseId: r.warehouseId, sku: r.sku, lot: r.lot, locationCode: r.locationCode, delta, balance: r.total });
  }
  for (const r of prev) if (!seen.has(r.id) && r.total !== 0) out.push({ inventoryId: r.id, warehouseId: r.warehouseId, sku: r.sku, lot: r.lot, locationCode: r.locationCode, delta: -r.total, balance: 0 });
  return out;
}

export const toEntries = (changes: StockChange[], meta: { timestamp: string; reason: string; ref: string; actor: string }, startSeq: number): LedgerEntry[] =>
  changes.map((c, i) => ({ id: `LG-${String(startSeq + i).padStart(6, "0")}`, timestamp: meta.timestamp, reason: meta.reason, ref: meta.ref, actor: meta.actor, ...c }));

/** Replaying entries per record must land on the current balance: used to detect a gap in the ledger. */
export function reconcile(entries: LedgerEntry[], inv: InventoryRecord[], baseline: InventoryRecord[]): string[] {
  const sum = new Map<string, number>();
  for (const e of entries) sum.set(e.inventoryId, (sum.get(e.inventoryId) ?? 0) + e.delta);
  const base = new Map(baseline.map((r) => [r.id, r.total]));
  const problems: string[] = [];
  for (const r of inv) if ((base.get(r.id) ?? 0) + (sum.get(r.id) ?? 0) !== r.total) problems.push(r.id);
  return problems;
}

/** Unit-of-measure conversion through "each". Cases use unitsPerCase; pallets need units per pallet. */
export function convertUnits(qty: number, from: "EA" | "CS" | "PLT", to: "EA" | "CS" | "PLT", unitsPerCase: number, casesPerPallet: number): number | null {
  if (!Number.isFinite(qty) || qty < 0 || unitsPerCase <= 0 || casesPerPallet <= 0) return null;
  const each = { EA: 1, CS: unitsPerCase, PLT: unitsPerCase * casesPerPallet };
  return Math.round(((qty * each[from]) / each[to]) * 10000) / 10000;
}
