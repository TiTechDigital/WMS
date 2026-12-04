import type { InventoryRecord, Location, Lpn, LpnType, Product } from "@/types";

const PALLET_TYPES = new Set(["pallet", "bulk", "cold"]);
export const lpnId = (n: number) => `LPN-${String(n).padStart(8, "0")}`;
export const nextLpnNumber = (lpns: Lpn[]) => lpns.reduce((m, l) => Math.max(m, Number(l.id.replace("LPN-", "")) || 0), 10_000_000) + 1;

/** Units on a standard pallet of this product. */
export const palletQty = (p?: Pick<Product, "unitsPerCase">) => Math.max(24, (p?.unitsPerCase ?? 1) * 20);

/** Split `total` into at most `maxCount` roughly even parts that sum to exactly `total`. */
export function splitEvenly(total: number, size: number, maxCount = 6): number[] {
  if (total <= 0) return [];
  const n = Math.max(1, Math.min(maxCount, Math.ceil(total / size)));
  const base = Math.floor(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0)).filter((q) => q > 0);
}

/** Initial LPNs: every record held in a pallet, bulk or cold location is covered, totals match exactly. */
export function buildLpns(inventory: InventoryRecord[], locations: Location[], products: Product[]): Lpn[] {
  const typeOf = new Map(locations.map((l) => [`${l.warehouseId}:${l.code}`, l.type]));
  const prod = new Map(products.map((p) => [p.id, p]));
  const out: Lpn[] = [];
  let n = 10_000_000;
  for (const r of inventory) {
    const t = typeOf.get(`${r.warehouseId}:${r.locationCode}`);
    if (!t || !PALLET_TYPES.has(t) || r.total <= 0) continue;
    for (const q of splitEvenly(r.total, palletQty(prod.get(r.productId)))) {
      out.push({ id: lpnId(++n), warehouseId: r.warehouseId, type: "pallet", locationCode: r.locationCode, productId: r.productId, sku: r.sku, productName: r.productName, lot: r.lot, expiresAt: r.expiresAt, quantity: q, createdAt: r.updatedAt });
    }
  }
  return out;
}

/** LPNs for a goods receipt of `quantity` units: one per full pallet plus a partial. */
export function lpnsForReceipt(base: Pick<Lpn, "warehouseId" | "locationCode" | "productId" | "sku" | "productName" | "lot" | "expiresAt" | "createdAt">, quantity: number, product: Product | undefined, start: number, type: LpnType = "pallet"): Lpn[] {
  const size = palletQty(product);
  const parts: number[] = [];
  for (let left = quantity; left > 0; left -= size) parts.push(Math.min(size, left));
  return parts.map((q, i) => ({ ...base, id: lpnId(start + i), type, quantity: q }));
}

export const sameStock = (a: Lpn, b: Lpn) => a.warehouseId === b.warehouseId && a.productId === b.productId && a.lot === b.lot && a.locationCode === b.locationCode;

export function splitLpn(lpn: Lpn, quantity: number, newId: string): { ok: true; kept: Lpn; created: Lpn } | { ok: false; error: string } {
  if (!Number.isInteger(quantity) || quantity < 1) return { ok: false, error: "Enter a whole number of units." };
  if (quantity >= lpn.quantity) return { ok: false, error: `Enter fewer than the ${lpn.quantity} units on this LPN.` };
  return { ok: true, kept: { ...lpn, quantity: lpn.quantity - quantity }, created: { ...lpn, id: newId, quantity } };
}

export function mergeLpns(lpns: Lpn[]): { ok: true; merged: Lpn; removed: string[] } | { ok: false; error: string } {
  if (lpns.length < 2) return { ok: false, error: "Select at least two LPNs." };
  if (!lpns.every((l) => sameStock(l, lpns[0]))) return { ok: false, error: "LPNs can only be merged when SKU, lot and location match." };
  const [first, ...rest] = lpns;
  return { ok: true, merged: { ...first, quantity: lpns.reduce((s, l) => s + l.quantity, 0) }, removed: rest.map((l) => l.id) };
}

/** Can this LPN go to `dest`? Destination must be active, have room, and not mix lots of the same SKU. */
export function canMoveLpn(lpn: Lpn, dest: Location | undefined, inventory: InventoryRecord[]): string | null {
  if (!dest) return "Location not found.";
  if (dest.warehouseId !== lpn.warehouseId) return "Location belongs to another site.";
  if (dest.code === lpn.locationCode) return "LPN is already in that location.";
  if (dest.status !== "active") return `Location is ${dest.status}.`;
  if (dest.type === "dock") return "Stock cannot be stored at a dock door.";
  if (dest.capacity - dest.occupied < lpn.quantity) return `Only ${Math.max(0, dest.capacity - dest.occupied)} units of room at ${dest.code}.`;
  const there = inventory.find((r) => r.warehouseId === lpn.warehouseId && r.locationCode === dest.code && r.productId === lpn.productId && r.total > 0);
  if (there && there.lot !== lpn.lot) return `${dest.code} already holds lot ${there.lot} of this SKU. Lots cannot be mixed.`;
  return null;
}

/** Keep LPN totals at or below inventory. If stock dropped (pick, adjustment, transfer), trim the newest LPNs first. */
export function reconcileLpns(lpns: Lpn[], inventory: InventoryRecord[]): Lpn[] {
  const stock = new Map<string, number>();
  for (const r of inventory) stock.set(`${r.warehouseId}|${r.locationCode}|${r.productId}`, (stock.get(`${r.warehouseId}|${r.locationCode}|${r.productId}`) ?? 0) + r.total);
  const groups = new Map<string, Lpn[]>();
  for (const l of lpns) {
    const k = `${l.warehouseId}|${l.locationCode}|${l.productId}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  let changed = false;
  const next = new Map<string, number>();
  for (const [k, list] of groups) {
    let excess = list.reduce((s, l) => s + l.quantity, 0) - (stock.get(k) ?? 0);
    if (excess <= 0) continue;
    for (const l of [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))) {
      if (excess <= 0) break;
      const cut = Math.min(l.quantity, excess);
      next.set(l.id, l.quantity - cut);
      excess -= cut;
    }
  }
  if (next.size === 0) return lpns;
  changed = true;
  return changed ? lpns.map((l) => (next.has(l.id) ? { ...l, quantity: next.get(l.id)! } : l)).filter((l) => l.quantity > 0) : lpns;
}

/** Units on hand at a location+SKU that are not on any LPN (loose stock). */
export const looseUnits = (lpns: Lpn[], r: Pick<InventoryRecord, "warehouseId" | "locationCode" | "productId" | "total">) =>
  Math.max(0, r.total - lpns.filter((l) => l.warehouseId === r.warehouseId && l.locationCode === r.locationCode && l.productId === r.productId).reduce((s, l) => s + l.quantity, 0));
