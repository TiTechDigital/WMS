/**
 * The floor plan model: a drawing in metres made of zones, racks, walls and labels.
 * Everything here is pure (no React, no network) so the rules of drawing can be tested.
 */
export type ItemKind = "zone" | "rack" | "wall" | "label";
export type StorageType = "pick-bin" | "pallet" | "bulk" | "cold" | "staging" | "dock";

export interface PlanItem { id: string; kind: ItemKind; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> }
export interface PlanSettings { widthM: number; heightM: number; gridM: number; revision: number }
export interface Placement { locationId: string; itemId: string; bay: number; level: number }
export interface PlanDoc { layout: PlanSettings; items: PlanItem[]; placements: Placement[] }

export const STORAGE_TYPES: { value: StorageType; label: string; bayW: number; depth: number; capacity: number; color: string }[] = [
  { value: "pick-bin", label: "Pick shelving", bayW: 1.8, depth: 0.9, capacity: 120, color: "#2563eb" },
  { value: "pallet", label: "Pallet racking", bayW: 2.7, depth: 1.2, capacity: 480, color: "#7c3aed" },
  { value: "bulk", label: "Floor lanes (bulk)", bayW: 3, depth: 6, capacity: 1600, color: "#d97706" },
  { value: "cold", label: "Cold storage", bayW: 2.7, depth: 1.2, capacity: 240, color: "#0891b2" },
  { value: "staging", label: "Staging area", bayW: 2.4, depth: 2.4, capacity: 24, color: "#16a34a" },
  { value: "dock", label: "Dock doors", bayW: 3.6, depth: 1.6, capacity: 1, color: "#64748b" },
];
export const typeInfo = (t: unknown) => STORAGE_TYPES.find((x) => x.value === t) ?? STORAGE_TYPES[1];

const r2 = (n: number) => Math.round(n * 100) / 100;
export const snap = (v: number, grid: number) => (grid > 0 ? r2(Math.round(v / grid) * grid) : r2(v));
export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/* ── Racks ── */

export const rackBays = (i: PlanItem) => Number(i.props.bays) || 1;
export const rackLevels = (i: PlanItem) => Number(i.props.levels) || 1;
/** Bays run along the longer side of the rack. */
export const rackHorizontal = (i: PlanItem) => i.w >= i.h;

export function bayRect(i: PlanItem, bay: number) {
  const n = rackBays(i);
  return rackHorizontal(i) ? { x: i.x + ((bay - 1) * i.w) / n, y: i.y, w: i.w / n, h: i.h } : { x: i.x, y: i.y + ((bay - 1) * i.h) / n, w: i.w, h: i.h / n };
}

/** Which bay is at this point (1-based), or null. */
export function bayAt(i: PlanItem, px: number, py: number): number | null {
  if (px < i.x || px > i.x + i.w || py < i.y || py > i.y + i.h) return null;
  const n = rackBays(i);
  const f = rackHorizontal(i) ? (px - i.x) / i.w : (py - i.y) / i.h;
  return clamp(Math.floor(f * n) + 1, 1, n);
}

/* ── Creating things ── */

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-0000-0000-000000000000`);

/** The next free code such as R1, R2 … (racks) or Z1, Z2 … (zones). */
export function nextCode(items: PlanItem[], kind: "rack" | "zone"): string {
  const taken = new Set(items.filter((i) => i.kind === kind).map((i) => String(kind === "rack" ? i.props.prefix : i.props.code)));
  const stem = kind === "rack" ? "R" : "Z";
  for (let n = 1; ; n++) if (!taken.has(`${stem}${n}`)) return `${stem}${n}`;
}

export function newItem(kind: ItemKind, rect: { x: number; y: number; w: number; h: number }, items: PlanItem[], type: StorageType = "pallet"): PlanItem {
  const base = { id: uid(), kind, x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  if (kind === "rack") {
    const info = typeInfo(type);
    const horizontal = rect.w >= rect.h;
    const bays = Math.max(1, Math.round((horizontal ? rect.w : rect.h) / info.bayW));
    const prefix = nextCode(items, "rack");
    return { ...base, label: `Rack ${prefix}`, props: { prefix, bays, levels: type === "bulk" || type === "staging" || type === "dock" ? 1 : 4, type, capacity: info.capacity } };
  }
  if (kind === "zone") {
    const code = nextCode(items, "zone");
    return { ...base, label: `Zone ${code}`, props: { code, type, color: typeInfo(type).color } };
  }
  if (kind === "label") return { ...base, label: "Label", props: {} };
  return { ...base, label: "", props: {} };
}

/** Copy an item next to the original, with its own codes. */
export function duplicate(item: PlanItem, items: PlanItem[], grid: number): PlanItem {
  const props = { ...item.props };
  let label = item.label;
  if (item.kind === "rack") { props.prefix = nextCode(items, "rack"); label = `Rack ${props.prefix}`; }
  if (item.kind === "zone") { props.code = nextCode(items, "zone"); label = `Zone ${props.code}`; }
  const step = Math.max(grid, 1);
  return { ...item, id: uid(), x: item.x + step, y: item.y + step, label, props };
}

/** Turn a rack, zone or wall a quarter turn about its centre. */
export function rotate(item: PlanItem, grid: number): PlanItem {
  const cx = item.x + item.w / 2, cy = item.y + item.h / 2;
  return { ...item, x: snap(cx - item.h / 2, grid), y: snap(cy - item.w / 2, grid), w: item.h, h: item.w };
}

/* ── Moving and resizing ── */

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const MIN_SIZE = 0.3;

export function moveItem(from: PlanItem, dx: number, dy: number, grid: number, bounds: { w: number; h: number }): PlanItem {
  return { ...from, x: clamp(snap(from.x + dx, grid), 0, Math.max(0, bounds.w - from.w)), y: clamp(snap(from.y + dy, grid), 0, Math.max(0, bounds.h - from.h)) };
}

export function resizeItem(from: PlanItem, handle: Handle, dx: number, dy: number, grid: number, bounds: { w: number; h: number }): PlanItem {
  let { x, y, w, h } = from;
  const right = from.x + from.w, bottom = from.y + from.h;
  if (handle.includes("e")) w = clamp(snap(right + dx, grid), from.x + MIN_SIZE, bounds.w) - from.x;
  if (handle.includes("s")) h = clamp(snap(bottom + dy, grid), from.y + MIN_SIZE, bounds.h) - from.y;
  if (handle.includes("w")) { x = clamp(snap(from.x + dx, grid), 0, right - MIN_SIZE); w = right - x; }
  if (handle.includes("n")) { y = clamp(snap(from.y + dy, grid), 0, bottom - MIN_SIZE); h = bottom - y; }
  const next = { ...from, x: r2(x), y: r2(y), w: r2(w), h: r2(h) };
  // A rack keeps one bay per standard width as it is stretched, so the drawing and the bay count do not drift apart unnoticed.
  return next;
}

/** A rectangle dragged between two corners, snapped and positive. */
export function rectFrom(a: { x: number; y: number }, b: { x: number; y: number }, grid: number, bounds: { w: number; h: number }) {
  const x1 = clamp(snap(Math.min(a.x, b.x), grid), 0, bounds.w), y1 = clamp(snap(Math.min(a.y, b.y), grid), 0, bounds.h);
  const x2 = clamp(snap(Math.max(a.x, b.x), grid), 0, bounds.w), y2 = clamp(snap(Math.max(a.y, b.y), grid), 0, bounds.h);
  return { x: x1, y: y1, w: r2(x2 - x1), h: r2(y2 - y1) };
}

/* ── Hit testing ── */

const Z: Record<ItemKind, number> = { zone: 0, wall: 1, rack: 2, label: 3 };
export const sortedForDrawing = (items: PlanItem[]) => [...items].sort((a, b) => Z[a.kind] - Z[b.kind]);

/** The top-most item at a point. Zones only answer on their outline strip and label area, so racks inside them stay easy to click. */
export function hitTest(items: PlanItem[], px: number, py: number, pad = 0): PlanItem | null {
  const order = sortedForDrawing(items).reverse();
  for (const i of order) {
    if (px < i.x - pad || px > i.x + i.w + pad || py < i.y - pad || py > i.y + i.h + pad) continue;
    if (i.kind === "zone") {
      const edge = Math.max(pad, 0.6);
      const inner = px > i.x + edge && px < i.x + i.w - edge && py > i.y + 2.2 && py < i.y + i.h - edge;
      if (inner) continue;
    }
    return i;
  }
  return null;
}

/* ── Checks ── */

export interface Problem { itemId?: string; message: string; blocking: boolean }

export function problems(items: PlanItem[], s: Pick<PlanSettings, "widthM" | "heightM">): Problem[] {
  const out: Problem[] = [];
  const seen = new Map<string, string>(); const zones = new Map<string, string>();
  for (const i of items) {
    if (i.x < -0.01 || i.y < -0.01 || i.x + i.w > s.widthM + 0.01 || i.y + i.h > s.heightM + 0.01) out.push({ itemId: i.id, blocking: true, message: `${describe(i)} is outside the plan.` });
    if (i.kind === "rack") {
      const p = String(i.props.prefix ?? "");
      if (!/^[A-Z0-9]{1,8}$/.test(p)) out.push({ itemId: i.id, blocking: true, message: `${describe(i)} needs a code of 1–8 capital letters or digits.` });
      else if (seen.has(p)) out.push({ itemId: i.id, blocking: true, message: `Two racks use the code ${p}.` });
      seen.set(p, i.id);
      if (rackBays(i) * rackLevels(i) > 800) out.push({ itemId: i.id, blocking: true, message: `${describe(i)} has more than 800 locations.` });
    }
    if (i.kind === "zone") {
      const c = String(i.props.code ?? "");
      if (!/^[A-Z0-9]{1,6}$/.test(c)) out.push({ itemId: i.id, blocking: true, message: `${describe(i)} needs a code of 1–6 capital letters or digits.` });
      else if (zones.has(c)) out.push({ itemId: i.id, blocking: true, message: `Two zones use the code ${c}.` });
      zones.set(c, i.id);
    }
  }
  const racks = items.filter((i) => i.kind === "rack");
  for (let a = 0; a < racks.length; a++) for (let b = a + 1; b < racks.length; b++) {
    const A = racks[a], B = racks[b];
    if (A.x < B.x + B.w - 0.01 && B.x < A.x + A.w - 0.01 && A.y < B.y + B.h - 0.01 && B.y < A.y + A.h - 0.01) out.push({ itemId: A.id, blocking: false, message: `${describe(A)} overlaps ${describe(B)}.` });
  }
  return out;
}
export const describe = (i: PlanItem) => (i.kind === "rack" ? `Rack ${String(i.props.prefix ?? "")}` : i.kind === "zone" ? `Zone ${String(i.props.code ?? "")}` : i.kind === "label" ? `Label "${i.label}"` : "Wall");

/* ── Stock on the plan ── */

export interface PlanLocation { id: string; code: string; capacity: number; occupied: number; status: string }
export interface BayInfo { itemId: string; bay: number; pct: number; occupied: number; capacity: number; locations: { level: number; location: PlanLocation }[] }
export const bayKey = (itemId: string, bay: number) => `${itemId}|${bay}`;

/** Occupancy of every bay: units on hand over capacity across the levels of that bay. */
export function bayOccupancy(placements: Placement[], locations: PlanLocation[]): Map<string, BayInfo> {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const out = new Map<string, BayInfo>();
  for (const p of placements) {
    const l = byId.get(p.locationId);
    if (!l) continue;
    const k = bayKey(p.itemId, p.bay);
    let b = out.get(k);
    if (!b) out.set(k, (b = { itemId: p.itemId, bay: p.bay, pct: 0, occupied: 0, capacity: 0, locations: [] }));
    b.occupied += l.occupied; b.capacity += l.capacity;
    b.locations.push({ level: p.level, location: l });
  }
  for (const b of out.values()) { b.pct = b.capacity ? (b.occupied / b.capacity) * 100 : 0; b.locations.sort((x, y) => y.level - x.level); }
  return out;
}

/** Sequential ramp, one hue, light to dark. */
export const RAMP = ["#dbe7fd", "#b4cdfb", "#84acf6", "#5089f0", "#1b4fc4"];
export function heat(pct: number): string {
  if (pct <= 0) return "#ffffff";
  return pct <= 25 ? RAMP[0] : pct <= 50 ? RAMP[1] : pct <= 75 ? RAMP[2] : pct <= 90 ? RAMP[3] : RAMP[4];
}
export const heatText = (pct: number) => (pct > 90 ? "#ffffff" : "#111827");

/* ── Undo ── */

export interface History<T> { past: T[]; present: T; future: T[] }
export const startHistory = <T,>(present: T): History<T> => ({ past: [], present, future: [] });
export function commit<T>(h: History<T>, next: T, limit = 100): History<T> {
  return JSON.stringify(h.present) === JSON.stringify(next) ? h : { past: [...h.past, h.present].slice(-limit), present: next, future: [] };
}
export const undo = <T,>(h: History<T>): History<T> => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h);
export const redo = <T,>(h: History<T>): History<T> => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h);
