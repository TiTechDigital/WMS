import type { InventoryRecord, Kit, KitBuild, WarehouseId } from "@/types";

/** Sellable (not held, not expired is checked by caller) on-hand of a product at a site. */
export const onHand = (inv: InventoryRecord[], wh: WarehouseId, productId: string) =>
  inv.filter((r) => r.warehouseId === wh && r.productId === productId && !r.hold).reduce((s, r) => s + r.available, 0);

/** How many complete kits the available components allow, and which component limits it. */
export function maxBuildable(kit: Kit, inv: InventoryRecord[], wh: WarehouseId): { max: number; limiting?: string } {
  let max = Infinity;
  let limiting: string | undefined;
  for (const c of kit.components) {
    const n = Math.floor(onHand(inv, wh, c.productId) / c.quantity);
    if (n < max) { max = n; limiting = c.sku; }
  }
  return { max: Number.isFinite(max) ? max : 0, limiting };
}

/** Component draws for a build, taking from the largest available records first. Null if short. */
export function planBuild(kit: Kit, qty: number, inv: InventoryRecord[], wh: WarehouseId): { recordId: string; productId: string; locationCode: string; lot: string; take: number }[] | null {
  if (!Number.isInteger(qty) || qty <= 0) return null;
  const draws: { recordId: string; productId: string; locationCode: string; lot: string; take: number }[] = [];
  for (const c of kit.components) {
    let need = c.quantity * qty;
    const recs = inv.filter((r) => r.warehouseId === wh && r.productId === c.productId && !r.hold && r.available > 0).sort((a, b) => b.available - a.available || a.id.localeCompare(b.id));
    for (const r of recs) {
      if (need <= 0) break;
      const take = Math.min(need, r.available);
      draws.push({ recordId: r.id, productId: c.productId, locationCode: r.locationCode, lot: r.lot, take });
      need -= take;
    }
    if (need > 0) return null;
  }
  return draws;
}

export const kitStock = (builds: KitBuild[], kitId: string, wh: WarehouseId) => builds.filter((b) => b.kitId === kitId && b.warehouseId === wh).reduce((s, b) => s + b.quantity, 0);

/** Deterministic starter kits from products that are well stocked at the main site. */
export function seedKits(products: { id: string; sku: string }[], inv: InventoryRecord[]): Kit[] {
  const ok = products.filter((p) => onHand(inv, "WH-ATL", p.id) > 60).sort((a, b) => a.sku.localeCompare(b.sku));
  const c = (i: number, q: number) => ({ productId: ok[i].id, sku: ok[i].sku, quantity: q });
  if (ok.length < 6) return [];
  return [
    { id: "kit_1", sku: "KIT-STARTER", name: "Starter bundle", components: [c(0, 1), c(1, 2)] },
    { id: "kit_2", sku: "KIT-PRO", name: "Pro pack", components: [c(2, 2), c(3, 1), c(4, 1)] },
    { id: "kit_3", sku: "KIT-GIFT", name: "Gift set", components: [c(5, 1), c(1, 1)] },
  ];
}
