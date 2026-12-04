import type { Employee, InventoryRecord, Location, Order, PickTask, Priority, Product, WmsRules } from "@/types";
import { daysToExpiry, isSellable } from "./expiry";

const rank: Record<Priority, number> = { urgent: 4, high: 3, normal: 2, low: 1 };
const parts = (code: string) => code.split("-");
export const zoneOfCode = (code: string) => parts(code)[1] ?? "";

/* ───────────── Replenishment ───────────── */

export interface ReplenSuggestion {
  productId: string;
  sku: string;
  productName: string;
  to: string;
  from: string;
  fromLot: string;
  quantity: number;
  fillPct: number;
}

/**
 * Pick faces below the trigger fill level get topped up to the target level from reserve stock.
 * The source is the sellable reserve record with the earliest expiry (so FEFO holds through the pick face).
 */
export function replenishmentNeeds(inventory: InventoryRecord[], locations: Location[], rules: WmsRules["replenishment"], now: Date, warehouseId: string): ReplenSuggestion[] {
  const locs = new Map(locations.filter((l) => l.warehouseId === warehouseId).map((l) => [l.code, l]));
  const spare = new Map<string, number>(); // quantity already earmarked per source record
  const out: ReplenSuggestion[] = [];
  const faces = inventory.filter((r) => r.warehouseId === warehouseId && locs.get(r.locationCode)?.type === "pick-bin" && locs.get(r.locationCode)?.status === "active");
  for (const f of faces) {
    const loc = locs.get(f.locationCode)!;
    const fill = (f.total / loc.capacity) * 100;
    if (fill >= rules.triggerPct) continue;
    const want = Math.floor((rules.targetPct / 100) * loc.capacity) - f.total;
    if (want <= 0) continue;
    const sources = inventory
      .filter((r) => r.warehouseId === warehouseId && r.productId === f.productId && r.id !== f.id && (rules.fromTypes as string[]).includes(locs.get(r.locationCode)?.type ?? "") && isSellable(r, now, 0))
      .sort((a, b) => (daysToExpiry(a, now) ?? Infinity) - (daysToExpiry(b, now) ?? Infinity) || b.total - a.total);
    const src = sources.find((s) => s.total - s.reserved - (spare.get(s.id) ?? 0) > 0);
    if (!src) continue;
    const qty = Math.min(want, src.total - src.reserved - (spare.get(src.id) ?? 0));
    spare.set(src.id, (spare.get(src.id) ?? 0) + qty);
    out.push({ productId: f.productId, sku: f.sku, productName: f.productName, to: f.locationCode, from: src.locationCode, fromLot: src.lot, quantity: qty, fillPct: Math.round(fill) });
  }
  return out.sort((a, b) => a.fillPct - b.fillPct);
}

/* ───────────── Waves ───────────── */

export interface WaveProposal {
  key: string;
  label: string;
  orderIds: string[];
  units: number;
  lines: number;
  earliestShipBy: string;
  atRisk: boolean;
}

const primaryZone = (o: Order) => zoneOfCode(o.lines[0]?.locationCode ?? "") || "A";
const groupKey = (o: Order, by: WmsRules["wave"]["groupBy"]) => (by === "carrier" ? o.carrier : by === "zone" ? `Zone ${primaryZone(o)}` : `${o.priority[0].toUpperCase()}${o.priority.slice(1)} priority`);

/** Group releasable orders into waves by the configured rule, capped at `maxOrders`, most urgent ship-by first. */
export function proposeWaves(orders: Order[], rules: WmsRules["wave"], now: Date): WaveProposal[] {
  const eligible = orders.filter((o) => o.status === "new" && o.lines.length > 0);
  const groups = new Map<string, Order[]>();
  for (const o of eligible) groups.set(groupKey(o, rules.groupBy), [...(groups.get(groupKey(o, rules.groupBy)) ?? []), o]);
  const waves: WaveProposal[] = [];
  for (const [label, list] of groups) {
    const sorted = [...list].sort((a, b) => rank[b.priority] - rank[a.priority] || a.requestedShipAt.localeCompare(b.requestedShipAt));
    for (let i = 0; i < sorted.length; i += rules.maxOrders) {
      const chunk = sorted.slice(i, i + rules.maxOrders);
      const earliest = chunk.reduce((m, o) => (o.requestedShipAt < m ? o.requestedShipAt : m), chunk[0].requestedShipAt);
      const n = Math.floor(i / rules.maxOrders) + 1;
      waves.push({
        key: `${label}#${n}`,
        label: sorted.length > rules.maxOrders ? `${label} · part ${n}` : label,
        orderIds: chunk.map((o) => o.id),
        units: chunk.reduce((s, o) => s + o.lines.reduce((a, l) => a + l.quantity, 0), 0),
        lines: chunk.reduce((s, o) => s + o.lines.length, 0),
        earliestShipBy: earliest,
        atRisk: new Date(earliest).getTime() - now.getTime() < rules.cutoffBufferMin * 60000,
      });
    }
  }
  return waves.sort((a, b) => Number(b.atRisk) - Number(a.atRisk) || a.earliestShipBy.localeCompare(b.earliestShipBy));
}

/* ───────────── Pick path ───────────── */

/** Serpentine order through aisles: zone, aisle, rack (alternating direction by aisle), level, bin. */
export function pathKey(code: string): [string, number, number, string, string] {
  const [, zone = "", aisle = "0", rack = "0", shelf = "", bin = ""] = parts(code);
  const a = parseInt(aisle, 10) || 0;
  const r = parseInt(rack, 10) || 0;
  return [zone, a, a % 2 === 0 ? -r : r, shelf, bin];
}
export function sequenceByPath<T extends { locationCode: string }>(lines: T[]): T[] {
  return [...lines].sort((x, y) => {
    const a = pathKey(x.locationCode);
    const b = pathKey(y.locationCode);
    return a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2] || a[3].localeCompare(b[3]) || a[4].localeCompare(b[4]);
  });
}
/** Rough walking cost: aisle changes weigh more than moving along a rack. */
export function pathCost(lines: { locationCode: string }[]): number {
  let cost = 0;
  for (let i = 1; i < lines.length; i++) {
    const a = parts(lines[i - 1].locationCode);
    const b = parts(lines[i].locationCode);
    cost += (a[1] === b[1] ? 0 : 20) + Math.abs((parseInt(a[2], 10) || 0) - (parseInt(b[2], 10) || 0)) * 5 + Math.abs((parseInt(a[3], 10) || 0) - (parseInt(b[3], 10) || 0)) * 2;
  }
  return cost;
}

/* ───────────── Slotting ───────────── */

export interface SlotSuggestion {
  productId: string;
  sku: string;
  productName: string;
  kind: "promote" | "demote";
  units: number;
  from: string;
  to: string;
  reason: string;
}

/**
 * Velocity-based slotting. SKUs in the top fifth by units ordered that sit only in reserve should get a
 * pick face; slow SKUs that occupy a pick face should give it up. Targets are free, active locations.
 */
export function slottingSuggestions(orders: Order[], inventory: InventoryRecord[], locations: Location[], warehouseId: string, limit = 10): SlotSuggestion[] {
  const locs = new Map(locations.filter((l) => l.warehouseId === warehouseId).map((l) => [l.code, l]));
  const velocity = new Map<string, number>();
  orders.filter((o) => o.warehouseId === warehouseId && o.status !== "cancelled").forEach((o) => o.lines.forEach((l) => velocity.set(l.productId, (velocity.get(l.productId) ?? 0) + l.quantity)));
  const stock = inventory.filter((r) => r.warehouseId === warehouseId && r.total > 0);
  const ranked = [...new Set(stock.map((r) => r.productId))].sort((a, b) => (velocity.get(b) ?? 0) - (velocity.get(a) ?? 0));
  const fast = new Set(ranked.slice(0, Math.max(1, Math.ceil(ranked.length * 0.2))));
  const occupied = new Set(stock.map((r) => r.locationCode));
  const freeFaces = [...locs.values()].filter((l) => l.type === "pick-bin" && l.status === "active" && !occupied.has(l.code)).sort((a, b) => a.code.localeCompare(b.code));
  const freeReserve = [...locs.values()].filter((l) => (l.type === "pallet" || l.type === "bulk") && l.status === "active" && !occupied.has(l.code)).sort((a, b) => a.code.localeCompare(b.code));
  const out: SlotSuggestion[] = [];

  for (const pid of ranked.filter((p) => fast.has(p))) {
    const recs = stock.filter((r) => r.productId === pid);
    if (recs.some((r) => locs.get(r.locationCode)?.type === "pick-bin")) continue;
    const src = [...recs].sort((a, b) => b.total - a.total)[0];
    const face = freeFaces.shift();
    if (src && face) out.push({ productId: pid, sku: src.sku, productName: src.productName, kind: "promote", units: Math.min(src.total, face.capacity), from: src.locationCode, to: face.code, reason: `Top-seller (${velocity.get(pid) ?? 0} units ordered) has no pick face` });
  }
  for (const pid of [...ranked].reverse().filter((p) => !fast.has(p))) {
    const face = stock.find((r) => r.productId === pid && locs.get(r.locationCode)?.type === "pick-bin");
    const dest = freeReserve.shift();
    if (face && dest && (velocity.get(pid) ?? 0) <= (velocity.get(ranked[Math.floor(ranked.length / 2)]) ?? 0) / 2) out.push({ productId: pid, sku: face.sku, productName: face.productName, kind: "demote", units: face.total, from: face.locationCode, to: dest.code, reason: `Slow mover (${velocity.get(pid) ?? 0} units ordered) is using a pick face` });
  }
  return out.slice(0, limit);
}

/* ───────────── Backorders ───────────── */

export function backorderChild(o: Order, nowIso: string): Order | null {
  if (!o.backorder?.length) return null;
  const price = new Map(o.lines.map((l) => [l.productId, l]));
  return {
    ...o,
    id: `${o.id}-B`,
    status: "new",
    createdAt: nowIso,
    shippedAt: undefined,
    trackingNumber: undefined,
    reservations: undefined,
    backorder: undefined,
    notes: `Backorder of ${o.id}`,
    cartons: 1,
    lines: o.backorder.map((b) => {
      const src = price.get(b.productId)!;
      return { ...src, quantity: b.quantity, picked: 0, packed: 0, lot: undefined, locationCode: src.locationCode };
    }),
  };
}

/* ───────────── Labor ───────────── */

export const LABOR_STANDARD: Record<string, number> = { Picker: 120, Packer: 90, Receiver: 80, "Forklift Operator": 60, "Inventory Controller": 70 };

export function performance(e: Pick<Employee, "role" | "unitsPerHour">) {
  const std = LABOR_STANDARD[e.role];
  return std ? Math.round((e.unitsPerHour / std) * 100) : null;
}

/** Spread unassigned tasks over available pickers: same zone first, then lightest load, ties by accuracy. */
export function suggestAssignments(tasks: PickTask[], employees: Employee[]): { taskId: string; employeeId: string; reason: string }[] {
  const pickers = employees.filter((e) => e.role === "Picker" && (e.status === "on_shift" || e.status === "on_break"));
  const load = new Map(pickers.map((e) => [e.id, tasks.filter((t) => t.assigneeId === e.id && t.status !== "completed").length]));
  const out: { taskId: string; employeeId: string; reason: string }[] = [];
  const open = tasks.filter((t) => !t.assigneeId && t.status !== "completed").sort((a, b) => rank[b.priority] - rank[a.priority] || a.dueAt.localeCompare(b.dueAt));
  for (const t of open) {
    const best = [...pickers].sort((a, b) => Number(b.zone === t.zone) - Number(a.zone === t.zone) || (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || b.accuracy - a.accuracy)[0];
    if (!best) break;
    load.set(best.id, (load.get(best.id) ?? 0) + 1);
    out.push({ taskId: t.id, employeeId: best.id, reason: best.zone === t.zone ? `Works zone ${t.zone}` : "Lightest load" });
  }
  return out;
}

export const productsById = (p: Product[]) => new Map(p.map((x) => [x.id, x]));
