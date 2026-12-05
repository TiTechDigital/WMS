import type { Employee, InventoryRecord, Location, Order, PickTask, Priority } from "@/types";
import { LABOR_STANDARD, pathCost, zoneOfCode } from "./planning";

/**
 * Optimisers for waves, slotting, task interleaving and labour. Each one measures a plain cost model
 * (walking distance, aisle visits, empty travel, headcount gap), compares its answer with the simple
 * baseline, and returns the better of the two, so it is never worse than what it replaces.
 * The cost model is a distance estimate from location codes, not a measured floor plan.
 */

const parts = (code: string) => code.split("-");
const aisleOf = (code: string) => `${zoneOfCode(code)}-${parts(code)[2] ?? "0"}`;
/** Walking cost between two location codes (the same model the pick-path uses). */
export const walk = (a: string, b: string) => pathCost([{ locationCode: a }, { locationCode: b }]);
/** Distance from the dispatch point, taken as the first aisle of the first zone. */
export const dockDistance = (code: string, warehouse = parts(code)[0] ?? "WH") => walk(`${warehouse}-A-00-00`, code);

const rank: Record<Priority, number> = { urgent: 4, high: 3, normal: 2, low: 1 };

/* ───────────── Waves ───────────── */

export interface WaveLimits { maxOrders: number; maxUnits?: number; maxLines?: number; cutoffBufferMin: number }
export interface OptimizedWave { key: string; orderIds: string[]; units: number; lines: number; aisles: number; earliestShipBy: string; atRisk: boolean }
export interface WaveResult { waves: OptimizedWave[]; aisleVisits: number; baselineAisleVisits: number; method: "affinity" | "baseline" }

const orderUnits = (o: Order) => o.lines.reduce((s, l) => s + l.quantity, 0);
const orderAisles = (o: Order) => new Set(o.lines.map((l) => aisleOf(l.locationCode)));

function describe(label: string, list: Order[], now: Date, buffer: number): OptimizedWave {
  const aisles = new Set<string>();
  list.forEach((o) => orderAisles(o).forEach((a) => aisles.add(a)));
  const earliest = list.reduce((m, o) => (o.requestedShipAt < m ? o.requestedShipAt : m), list[0].requestedShipAt);
  return { key: label, orderIds: list.map((o) => o.id), units: list.reduce((s, o) => s + orderUnits(o), 0), lines: list.reduce((s, o) => s + o.lines.length, 0), aisles: aisles.size, earliestShipBy: earliest, atRisk: new Date(earliest).getTime() - now.getTime() < buffer * 60000 };
}

/** The simple plan: most urgent first, filled in order up to the limits. */
function sequentialWaves(orders: Order[], lim: WaveLimits, _now: Date): Order[][] {
  const sorted = [...orders].sort((a, b) => rank[b.priority] - rank[a.priority] || a.requestedShipAt.localeCompare(b.requestedShipAt));
  return pack(sorted, lim, () => 0);
}

const fits = (cur: Order[], o: Order, lim: WaveLimits) =>
  cur.length < lim.maxOrders &&
  (lim.maxUnits === undefined || cur.reduce((s, x) => s + orderUnits(x), 0) + orderUnits(o) <= lim.maxUnits || cur.length === 0) &&
  (lim.maxLines === undefined || cur.reduce((s, x) => s + x.lines.length, 0) + o.lines.length <= lim.maxLines || cur.length === 0);

/** Fill waves one at a time. `score` ranks the next order to add (higher is better); the seed is always the most urgent left. */
function pack(sortedByUrgency: Order[], lim: WaveLimits, scoreFor: (cur: Order[], o: Order) => number): Order[][] {
  const left = [...sortedByUrgency];
  const waves: Order[][] = [];
  while (left.length) {
    const cur = [left.shift()!];
    for (;;) {
      let best = -1;
      let bestScore = -Infinity;
      for (let i = 0; i < left.length; i++) {
        if (!fits(cur, left[i], lim)) continue;
        const s = scoreFor(cur, left[i]);
        if (s > bestScore) { bestScore = s; best = i; }
      }
      if (best < 0) break;
      cur.push(left.splice(best, 1)[0]);
    }
    waves.push(cur);
  }
  return waves;
}

const visits = (waves: Order[][]) => waves.reduce((s, w) => s + new Set(w.flatMap((o) => [...orderAisles(o)])).size, 0);

/**
 * Group open orders so each wave touches as few aisles as possible while urgent work still goes first.
 * Urgency tiers are never mixed: orders inside the cutoff buffer (or marked urgent) form their own waves.
 */
export function optimizeWaves(orders: Order[], lim: WaveLimits, now: Date): WaveResult {
  const eligible = orders.filter((o) => o.status === "new" && o.lines.length > 0);
  const hot = (o: Order) => o.priority === "urgent" || new Date(o.requestedShipAt).getTime() - now.getTime() < lim.cutoffBufferMin * 60000;
  const tiers = [eligible.filter(hot), eligible.filter((o) => !hot(o))];
  const sortU = (l: Order[]) => [...l].sort((a, b) => rank[b.priority] - rank[a.priority] || a.requestedShipAt.localeCompare(b.requestedShipAt));
  const base = tiers.flatMap((t) => sequentialWaves(t, lim, now));
  const tuned = tiers.flatMap((t) =>
    pack(sortU(t), lim, (cur, o) => {
      const have = new Set(cur.flatMap((x) => [...orderAisles(x)]));
      const mine = orderAisles(o);
      let shared = 0;
      mine.forEach((a) => { if (have.has(a)) shared++; });
      return shared * 10 - (mine.size - shared) * 10 + o.lines.length * 0.01; // reuse aisles already in the wave, penalise new ones
    })
  );
  const baseV = visits(base);
  const useTuned = visits(tuned) < baseV;
  const chosen = useTuned ? tuned : base;
  return { waves: chosen.map((w, i) => describe(`Wave ${i + 1}`, w, now, lim.cutoffBufferMin)), aisleVisits: useTuned ? visits(tuned) : baseV, baselineAisleVisits: baseV, method: useTuned ? "affinity" : "baseline" };
}

/* ───────────── Slotting ───────────── */

export interface SlotMove { sku: string; productId: string; inventoryId: string; from: string; to: string; units: number; kind: "swap" | "promote"; saving: number; reason: string }
export interface SlottingResult { moves: SlotMove[]; costBefore: number; costAfter: number; savingPct: number }

/**
 * Put the fastest SKUs on the pick faces closest to dispatch. Cost = units picked × distance from dispatch.
 * Works by exchanging two stocked faces whenever that lowers the cost and both quantities fit, then by
 * promoting fast reserve-only SKUs onto free faces. Every move strictly lowers the cost, so the total never rises.
 */
export function optimizeSlotting(orders: Order[], inventory: InventoryRecord[], locations: Location[], warehouseId: string, opts: { maxMoves?: number } = {}): SlottingResult {
  const maxMoves = opts.maxMoves ?? 40;
  const locs = new Map(locations.filter((l) => l.warehouseId === warehouseId && l.status === "active").map((l) => [l.code, l]));
  const velocity = new Map<string, number>();
  orders.filter((o) => o.warehouseId === warehouseId && o.status !== "cancelled").forEach((o) => o.lines.forEach((l) => velocity.set(l.productId, (velocity.get(l.productId) ?? 0) + l.quantity)));
  const stock = inventory.filter((r) => r.warehouseId === warehouseId && r.total > 0 && !r.hold);
  const faces = stock.filter((r) => locs.get(r.locationCode)?.type === "pick-bin");
  const perProduct = new Map<string, number>();
  faces.forEach((f) => perProduct.set(f.productId, (perProduct.get(f.productId) ?? 0) + 1));
  type Item = { rec: InventoryRecord; at: string; v: number };
  const items: Item[] = faces.map((r) => ({ rec: r, at: r.locationCode, v: (velocity.get(r.productId) ?? 0) / (perProduct.get(r.productId) ?? 1) }));
  const dist = (c: string) => dockDistance(c, warehouseId);
  const cap = (c: string) => locs.get(c)?.capacity ?? 0;
  const cost = (xs: Item[]) => xs.reduce((s, i) => s + i.v * dist(i.at), 0);
  const costBefore = cost(items);
  const moves: SlotMove[] = [];

  // Exchanges between two stocked faces.
  let improved = true;
  while (improved && moves.length + 2 <= maxMoves) {
    improved = false;
    let best: { a: number; b: number; gain: number } | null = null;
    for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
      const A = items[a], B = items[b];
      if (A.rec.productId === B.rec.productId) continue;
      if (A.rec.total > cap(B.at) || B.rec.total > cap(A.at)) continue;
      const gain = (A.v - B.v) * (dist(A.at) - dist(B.at)); // positive when the faster item is the farther one
      if (gain > 1e-9 && (!best || gain > best.gain)) best = { a, b, gain };
    }
    if (best) {
      const A = items[best.a], B = items[best.b];
      const fast = A.v >= B.v ? A : B, slow = fast === A ? B : A;
      moves.push({ sku: fast.rec.sku, productId: fast.rec.productId, inventoryId: fast.rec.id, from: fast.at, to: slow.at, units: fast.rec.total, kind: "swap", saving: Math.round(best.gain), reason: `Faster seller (${Math.round(fast.v)} units) moves closer to dispatch` });
      moves.push({ sku: slow.rec.sku, productId: slow.rec.productId, inventoryId: slow.rec.id, from: slow.at, to: fast.at, units: slow.rec.total, kind: "swap", saving: 0, reason: `Swaps places with ${fast.rec.sku}` });
      [A.at, B.at] = [B.at, A.at];
      improved = true;
    }
  }

  // Promote fast reserve-only SKUs onto free faces; the reserve walk is taken as dispatch distance plus a fixed penalty.
  const RESERVE_PENALTY = 40;
  const taken = new Set(items.map((i) => i.at));
  const free = [...locs.values()].filter((l) => l.type === "pick-bin" && !taken.has(l.code) && !stock.some((r) => r.locationCode === l.code)).sort((a, b) => dist(a.code) - dist(b.code));
  const haveFace = new Set(faces.map((f) => f.productId));
  const reserve = stock.filter((r) => !haveFace.has(r.productId) && ["pallet", "bulk"].includes(locs.get(r.locationCode)?.type ?? "")).sort((a, b) => (velocity.get(b.productId) ?? 0) - (velocity.get(a.productId) ?? 0));
  const done = new Set<string>();
  for (const r of reserve) {
    if (moves.length >= maxMoves || !free.length) break;
    if (done.has(r.productId)) continue;
    const v = velocity.get(r.productId) ?? 0;
    const face = free[0];
    const gain = v * (dist(r.locationCode) + RESERVE_PENALTY - dist(face.code));
    if (v <= 0 || gain <= 0) continue;
    free.shift();
    done.add(r.productId);
    items.push({ rec: r, at: face.code, v });
    moves.push({ sku: r.sku, productId: r.productId, inventoryId: r.id, from: r.locationCode, to: face.code, units: Math.min(r.total, face.capacity), kind: "promote", saving: Math.round(gain), reason: `Top seller (${v} units ordered) has no pick face` });
  }

  // `cost` ignores the reserve penalty after promotion, so express the final saving from the moves themselves.
  const saved = moves.reduce((s, m) => s + m.saving, 0);
  const costAfter = Math.max(0, costBefore - saved);
  return { moves, costBefore: Math.round(costBefore), costAfter: Math.round(costAfter), savingPct: costBefore > 0 ? Math.round(((costBefore - costAfter) / costBefore) * 100) : 0 };
}

/* ───────────── Task interleaving ───────────── */

export interface Leg { id: string; from: string; to: string }
export interface InterleaveResult { order: Leg[]; emptyBefore: number; emptyAfter: number; method: "nearest" | "baseline" }

/** Empty travel: walking from where one job ends to where the next starts. */
export function emptyTravel(legs: Leg[], start?: string): number {
  let t = start && legs[0] ? walk(start, legs[0].from) : 0;
  for (let i = 1; i < legs.length; i++) t += walk(legs[i - 1].to, legs[i].from);
  return t;
}

/** Chain jobs so each starts near where the last ended (a putaway ending beside a pick, and so on). */
export function interleave(legs: Leg[], start?: string): InterleaveResult {
  const before = emptyTravel(legs, start);
  const left = [...legs];
  const chain: Leg[] = [];
  let here = start;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((l, i) => { const d = here ? walk(here, l.from) : 0; if (d < bd) { bd = d; bi = i; } });
    const next = left.splice(bi, 1)[0];
    chain.push(next);
    here = next.to;
  }
  const after = emptyTravel(chain, start);
  return after < before ? { order: chain, emptyBefore: before, emptyAfter: after, method: "nearest" } : { order: legs, emptyBefore: before, emptyAfter: before, method: "baseline" };
}

/* ───────────── Labour planning ───────────── */

export interface Demand { role: Employee["role"]; units: number; dueAt: string }
export interface LabourRow { role: Employee["role"]; hour: string; minutes: number; needed: number; available: number; gap: number }
export interface LabourPlan { rows: LabourRow[]; shortfalls: LabourRow[]; peakGap: number }

const SHIFT_HOURS: Record<Employee["shift"], [number, number]> = { Morning: [6, 14], Afternoon: [14, 22], Night: [22, 6] };
const onShift = (e: Employee, hour: number) => {
  const [s, f] = SHIFT_HOURS[e.shift];
  return s < f ? hour >= s && hour < f : hour >= s || hour < f;
};
const WORKABLE = new Set<Employee["status"]>(["on_shift", "on_break"]);

/** Work to do, by role, from open pick tasks and orders waiting to be packed. Picking uses the task lines; packing is the unpicked-to-shipped units. */
export function demandFromWork(tasks: PickTask[], orders: Order[], expectedReceiptUnits: { units: number; dueAt: string }[] = []): Demand[] {
  const d: Demand[] = [];
  for (const t of tasks.filter((t) => t.status !== "completed")) d.push({ role: "Picker", units: t.lines.reduce((s, l) => s + l.quantity, 0), dueAt: t.dueAt });
  for (const o of orders.filter((o) => ["allocated", "picked"].includes(o.status))) d.push({ role: "Packer", units: orderUnits(o), dueAt: o.requestedShipAt });
  for (const r of expectedReceiptUnits) d.push({ role: "Receiver", units: r.units, dueAt: r.dueAt });
  return d;
}

/**
 * Headcount needed in each hour versus people rostered on a shift covering that hour.
 * Work is spread over the hours before it is due (at least one), at a target utilisation, using the labour standards.
 */
export function planLabour(demand: Demand[], employees: Employee[], now: Date, horizonHours = 12, utilisation = 0.85): LabourPlan {
  const start = new Date(now); start.setMinutes(0, 0, 0);
  const minutes = new Map<string, number[]>();
  for (const d of demand) {
    const std = LABOR_STANDARD[d.role] ?? 80;
    const mins = (d.units / std) * 60;
    const dueIn = Math.max(1, Math.min(horizonHours, Math.ceil((new Date(d.dueAt).getTime() - start.getTime()) / 3600000)));
    const arr = minutes.get(d.role) ?? Array(horizonHours).fill(0);
    for (let h = 0; h < dueIn; h++) arr[h] += mins / dueIn;
    minutes.set(d.role, arr);
  }
  const roles = new Set<string>([...minutes.keys()]);
  const rows: LabourRow[] = [];
  for (const role of roles) {
    for (let h = 0; h < horizonHours; h++) {
      const at = new Date(start.getTime() + h * 3600000);
      const m = minutes.get(role)![h];
      const needed = Math.ceil(m / (60 * utilisation));
      const available = employees.filter((e) => e.role === role && WORKABLE.has(e.status) && onShift(e, at.getHours())).length;
      rows.push({ role: role as Employee["role"], hour: at.toISOString(), minutes: Math.round(m), needed, available, gap: needed - available });
    }
  }
  const shortfalls = rows.filter((r) => r.gap > 0);
  return { rows, shortfalls, peakGap: shortfalls.reduce((m, r) => Math.max(m, r.gap), 0) };
}
