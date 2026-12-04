import type { InventoryRecord, Location, Order, WmsRules } from "@/types";
import { allocateOrder, applyReservations } from "./allocation";
import { proposeWaves, replenishmentNeeds } from "./planning";

export interface SimulationResult {
  orders: number;
  fullyAllocated: number;
  partial: number;
  held: number;
  unitsRequested: number;
  unitsAllocated: number;
  fillRatePct: number;
  waves: number;
  wavesAtRisk: number;
  replenishments: number;
}

/**
 * Run the open "new" orders through allocation, waves and replenishment under a set of rules, on a copy of
 * the stock. Nothing is saved: the result only shows what the rules would do.
 */
export function simulateRules(rules: WmsRules, d: { orders: Order[]; inventory: InventoryRecord[]; locations: Location[]; warehouseId: string; now: Date }): SimulationResult {
  const open = d.orders.filter((o) => o.warehouseId === d.warehouseId && o.status === "new").sort((a, b) => a.requestedShipAt.localeCompare(b.requestedShipAt) || a.id.localeCompare(b.id));
  let stock = d.inventory;
  let full = 0, partial = 0, held = 0, requested = 0, allocated = 0;
  for (const o of open) {
    const want = o.lines.reduce((t, l) => t + l.quantity, 0);
    requested += want;
    const a = allocateOrder(o, stock, d.locations, rules.allocation, d.now);
    const got = a.reservations.reduce((t, r) => t + r.quantity, 0);
    allocated += got;
    if (a.blocked || a.nothing) held++;
    else if (a.complete) full++;
    else partial++;
    if (a.reservations.length) stock = applyReservations(stock, a.reservations, 1);
  }
  const waves = proposeWaves(open, rules.wave, d.now);
  return {
    orders: open.length, fullyAllocated: full, partial, held,
    unitsRequested: requested, unitsAllocated: allocated,
    fillRatePct: requested ? Math.round((allocated / requested) * 1000) / 10 : 100,
    waves: waves.length, wavesAtRisk: waves.filter((w) => w.atRisk).length,
    replenishments: replenishmentNeeds(stock, d.locations, rules.replenishment, d.now, d.warehouseId).length,
  };
}

export const SIM_LABELS: Record<keyof SimulationResult, string> = {
  orders: "Open orders", fullyAllocated: "Fully allocated", partial: "Partly allocated", held: "Held for stock",
  unitsRequested: "Units requested", unitsAllocated: "Units allocated", fillRatePct: "Fill rate %",
  waves: "Waves", wavesAtRisk: "Waves at cut-off risk", replenishments: "Pick faces to replenish",
};
/** Metrics where a higher number is the better outcome. */
export const HIGHER_IS_BETTER = new Set<keyof SimulationResult>(["fullyAllocated", "unitsAllocated", "fillRatePct"]);
export const LOWER_IS_BETTER = new Set<keyof SimulationResult>(["held", "partial", "wavesAtRisk", "replenishments"]);
