/**
 * The floor plan model: a drawing in metres made of zones, racks, walls and labels.
 * Everything here is pure (no React, no network) so the rules of drawing can be tested.
 */
export type ItemKind = "zone" | "rack" | "wall" | "label" | "door" | "column";
export type StorageType = "pick-bin" | "pallet" | "bulk" | "cold" | "staging" | "dock";

export interface PlanItem { id: string; kind: ItemKind; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> }
export interface PlanSettings { widthM: number; heightM: number; gridM: number; revision: number }
export interface Placement { locationId: string; itemId: string; bay: number; level: number }
export interface Background { x: number; y: number; w: number; h: number; opacity: number; version: number }
export interface PlanDoc { layout: PlanSettings; items: PlanItem[]; placements: Placement[]; background: Background | null }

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

/** "Door 1", "Door 2" … for the next dock door. */
export function nextDoorName(items: PlanItem[]): string {
  const taken = new Set(items.filter((i) => i.kind === "door").map((i) => i.label));
  for (let n = 1; ; n++) if (!taken.has(`Door ${n}`)) return `Door ${n}`;
}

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
  if (kind === "door") return { ...base, label: nextDoorName(items), props: { type: "dock" } };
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

const Z: Record<ItemKind, number> = { zone: 0, wall: 1, column: 2, rack: 3, door: 4, label: 5 };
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
export const describe = (i: PlanItem) => (i.kind === "rack" ? `Rack ${String(i.props.prefix ?? "")}` : i.kind === "zone" ? `Zone ${String(i.props.code ?? "")}` : i.kind === "label" ? `Label "${i.label}"` : i.kind === "door" ? i.label || "Door" : i.kind === "column" ? "Column" : "Wall");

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

/* ── Several shapes at once ── */

export interface Rect { x: number; y: number; w: number; h: number }
export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The smallest rectangle holding all the shapes. */
export function bbox(items: Rect[]): Rect | null {
  if (!items.length) return null;
  const x1 = Math.min(...items.map((i) => i.x)), y1 = Math.min(...items.map((i) => i.y));
  const x2 = Math.max(...items.map((i) => i.x + i.w)), y2 = Math.max(...items.map((i) => i.y + i.h));
  return { x: x1, y: y1, w: r2(x2 - x1), h: r2(y2 - y1) };
}

/** What a rubber band catches: shapes it touches, but a zone only when it is wholly inside (so drawing a band over a zone does not grab the zone behind its racks). */
export function inBand(items: PlanItem[], band: Rect): PlanItem[] {
  return items.filter((i) => (i.kind === "zone" ? i.x >= band.x && i.y >= band.y && i.x + i.w <= band.x + band.w && i.y + i.h <= band.y + band.h : intersects(i, band)));
}

/** Move a group by the same amount, keeping its shape and staying inside the plan. */
export function moveMany(items: PlanItem[], ids: ReadonlySet<string>, dx: number, dy: number, grid: number, bounds: { w: number; h: number }): PlanItem[] {
  const group = items.filter((i) => ids.has(i.id));
  const box = bbox(group);
  if (!box) return items;
  const nx = clamp(snap(box.x + dx, grid), 0, Math.max(0, bounds.w - box.w)) - box.x;
  const ny = clamp(snap(box.y + dy, grid), 0, Math.max(0, bounds.h - box.h)) - box.y;
  return items.map((i) => (ids.has(i.id) ? { ...i, x: r2(i.x + nx), y: r2(i.y + ny) } : i));
}

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
export function align(items: PlanItem[], ids: ReadonlySet<string>, mode: AlignMode): PlanItem[] {
  const box = bbox(items.filter((i) => ids.has(i.id)));
  if (!box) return items;
  return items.map((i) => {
    if (!ids.has(i.id)) return i;
    switch (mode) {
      case "left": return { ...i, x: box.x };
      case "right": return { ...i, x: r2(box.x + box.w - i.w) };
      case "center": return { ...i, x: r2(box.x + (box.w - i.w) / 2) };
      case "top": return { ...i, y: box.y };
      case "bottom": return { ...i, y: r2(box.y + box.h - i.h) };
      default: return { ...i, y: r2(box.y + (box.h - i.h) / 2) };
    }
  });
}

/** Spread three or more shapes so the gaps between them are equal. */
export function distribute(items: PlanItem[], ids: ReadonlySet<string>, axis: "x" | "y"): PlanItem[] {
  const group = items.filter((i) => ids.has(i.id)).sort((a, b) => a[axis] - b[axis]);
  if (group.length < 3) return items;
  const size = axis === "x" ? "w" : "h";
  const first = group[0], last = group[group.length - 1];
  const span = last[axis] + last[size] - first[axis];
  const gap = (span - group.reduce((n, g) => n + g[size], 0)) / (group.length - 1);
  const pos = new Map<string, number>();
  let at = first[axis];
  for (const g of group) { pos.set(g.id, r2(at)); at += g[size] + gap; }
  return items.map((i) => (pos.has(i.id) ? { ...i, [axis]: pos.get(i.id)! } : i));
}

/* ── Repeating a rack: the way big warehouses are drawn ── */

/** "A01" → { stem: "A", digits: 2 }; "R7" → { stem: "R", digits: 1 }; a code without a number counts from 1. */
function splitCode(code: string): { stem: string; digits: number } {
  const m = /^([A-Z]*?)(\d*)$/.exec(code);
  return { stem: m?.[1] || code.replace(/\d+$/, "") || "R", digits: m?.[2] ? m[2].length : 2 };
}

/** The next `count` free rack codes after the one given, continuing its numbering (A01 → A02, A03 …). */
export function nextRackCodes(items: PlanItem[], from: string, count: number): string[] {
  const { stem, digits } = splitCode(from);
  const taken = new Set(items.filter((i) => i.kind === "rack").map((i) => String(i.props.prefix)));
  const out: string[] = [];
  for (let n = 1; out.length < count && n < 100000; n++) {
    const code = `${stem}${String(n).padStart(digits, "0")}`;
    if (code.length <= 8 && !taken.has(code)) out.push(code);
  }
  return out;
}

export interface RepeatOptions { cols: number; rows: number; gapX: number; aisle: number; backToBack: boolean }
export const MAX_REPEAT = 400;

/**
 * Copies of a rack in a grid: `cols` along the row and `rows` of them down the plan, with an aisle between rows.
 * With `backToBack`, rows come in pairs that touch (as racks do in real aisles) and the aisle goes between pairs.
 * Copies that would not fit in the plan are left out and counted.
 */
export function repeatRack(source: PlanItem, items: PlanItem[], o: RepeatOptions, bounds: { w: number; h: number }): { created: PlanItem[]; skipped: number } {
  const total = Math.max(0, Math.min(o.cols * o.rows, MAX_REPEAT + 1) - 1);
  const codes = nextRackCodes(items, String(source.props.prefix ?? "R"), total);
  const created: PlanItem[] = [];
  let skipped = 0, k = 0;
  for (let row = 0; row < o.rows; row++) {
    const pairs = o.backToBack ? Math.floor(row / 2) : row;
    const y = source.y + (o.backToBack ? pairs * (2 * source.h + o.aisle) + (row % 2) * source.h : row * (source.h + o.aisle));
    for (let col = 0; col < o.cols; col++) {
      if (row === 0 && col === 0) continue;
      const x = source.x + col * (source.w + o.gapX);
      const code = codes[k++];
      if (!code) { skipped++; continue; }
      if (x + source.w > bounds.w + 0.01 || y + source.h > bounds.h + 0.01 || x < 0 || y < 0) { skipped++; continue; }
      created.push({ ...source, id: uid(), x: r2(x), y: r2(y), label: `Rack ${code}`, props: { ...source.props, prefix: code } });
    }
  }
  return { created, skipped };
}

/* ── Starting a plan ── */

const WALL = 0.3;
/** Four thin walls around the whole plan. */
export function outerWalls(w: number, h: number): PlanItem[] {
  return [
    { id: uid(), kind: "wall", x: 0, y: 0, w, h: WALL, label: "", props: {} },
    { id: uid(), kind: "wall", x: 0, y: r2(h - WALL), w, h: WALL, label: "", props: {} },
    { id: uid(), kind: "wall", x: 0, y: WALL, w: WALL, h: r2(h - 2 * WALL), label: "", props: {} },
    { id: uid(), kind: "wall", x: r2(w - WALL), y: WALL, w: WALL, h: r2(h - 2 * WALL), label: "", props: {} },
  ];
}

export type TemplateId = "walls" | "distribution";
export const TEMPLATES: { id: TemplateId; label: string; description: string }[] = [
  { id: "walls", label: "Empty building", description: "Just the outer walls. You draw everything else." },
  { id: "distribution", label: "Distribution centre", description: "Receiving and shipping docks, a pick area with shelving, a pallet hall and a cold room, laid out for you to adjust." },
];
export const SIZE_PRESETS = [
  { label: "Small · 40 × 30 m", w: 40, h: 30 },
  { label: "Medium · 80 × 50 m", w: 80, h: 50 },
  { label: "Large · 150 × 100 m", w: 150, h: 100 },
  { label: "Very large · 300 × 200 m", w: 300, h: 200 },
];

/** A believable starting layout that scales with the building, for people who would rather edit than draw from nothing. */
export function startPlan(template: TemplateId, w: number, h: number): PlanItem[] {
  const items = outerWalls(w, h);
  if (template === "walls") return items;
  const zone = (code: string, name: string, type: StorageType, x: number, y: number, zw: number, zh: number, temperature?: string): PlanItem =>
    ({ id: uid(), kind: "zone", x: r2(x), y: r2(y), w: r2(zw), h: r2(zh), label: name, props: { code, type, color: typeInfo(type).color, ...(temperature ? { temperature } : {}) } });
  const fill = (z: PlanItem, type: StorageType, prefix: string, levels: number, rowsMax: number): PlanItem[] => {
    const info = typeInfo(type);
    const innerW = z.w - 3, innerH = z.h - 3.5;
    const bays = Math.max(1, Math.min(40, Math.floor((innerW + 0.5) / info.bayW)));
    const rackW = Math.round(bays * info.bayW * 10) / 10;
    const aisle = type === "pick-bin" ? 2.4 : 3.4;
    const pairH = 2 * info.depth + aisle;
    const rows = Math.max(1, Math.min(rowsMax, Math.floor((innerH + aisle) / pairH) * 2));
    const first: PlanItem = { id: uid(), kind: "rack", x: r2(z.x + 1.5), y: r2(z.y + 2.4), w: rackW, h: info.depth, label: `Rack ${prefix}01`, props: { prefix: `${prefix}01`, bays, levels, type, capacity: info.capacity } };
    const { created } = repeatRack(first, [first], { cols: 1, rows, gapX: 0, aisle, backToBack: true }, { w: z.x + z.w, h: z.y + z.h });
    return [first, ...created];
  };
  const margin = 1.5, dockH = 7;
  const bodyY = margin + dockH + 2, bodyH = h - bodyY - margin;
  const inW = w - 2 * margin;
  const dockDoors = Math.max(2, Math.min(24, Math.floor((inW / 2) / 5)));
  const doors = (x0: number, label: string): PlanItem[] => Array.from({ length: dockDoors }, (_, n) => ({ id: uid(), kind: "door" as const, x: r2(x0 + 1 + n * 5), y: r2(margin + dockH - 0.2), w: 3.6, h: 0.5, label: `${label} ${n + 1}`, props: { type: "dock" } }));
  const recv = zone("RC", "Receiving", "staging", margin, margin, inW / 2 - 0.75, dockH);
  const ship = zone("SH", "Shipping", "staging", margin + inW / 2 + 0.75, margin, inW / 2 - 0.75, dockH);
  const colW = (inW - 2 * 1.5) / 3;
  const pick = zone("PK", "Pick area", "pick-bin", margin, bodyY, colW, bodyH);
  const pallet = zone("PL", "Pallet hall", "pallet", margin + colW + 1.5, bodyY, colW, bodyH);
  const cold = zone("CR", "Cold room", "cold", margin + 2 * (colW + 1.5), bodyY, colW, bodyH, "2–6 °C");
  items.push(recv, ship, ...doors(margin, "Receiving door"), ...doors(margin + inW / 2 + 0.75, "Shipping door"), pick, pallet, cold,
    ...fill(pick, "pick-bin", "A", 5, 60), ...fill(pallet, "pallet", "B", 4, 60), ...fill(cold, "cold", "C", 3, 40));
  return items;
}

/* ── Seeing a big plan ── */

/** A rack with its stock totalled over all its bays: what is drawn when the bays are too small to tell apart. */
export function rackOccupancy(bays: Map<string, BayInfo>): Map<string, { pct: number; occupied: number; capacity: number; placed: number }> {
  const out = new Map<string, { pct: number; occupied: number; capacity: number; placed: number }>();
  for (const b of bays.values()) {
    const r = out.get(b.itemId) ?? { pct: 0, occupied: 0, capacity: 0, placed: 0 };
    r.occupied += b.occupied; r.capacity += b.capacity; r.placed += b.locations.length;
    out.set(b.itemId, r);
  }
  for (const r of out.values()) r.pct = r.capacity ? (r.occupied / r.capacity) * 100 : 0;
  return out;
}

/** Picking activity per bay: units that left its locations lately. */
export function activityByBay(placements: Placement[], activity: { locationId: string; units: number }[]): Map<string, number> {
  const units = new Map(activity.map((a) => [a.locationId, a.units]));
  const out = new Map<string, number>();
  for (const p of placements) { const u = units.get(p.locationId); if (u) { const k = bayKey(p.itemId, p.bay); out.set(k, (out.get(k) ?? 0) + u); } }
  return out;
}

export const HOT_RAMP = ["#fde9c9", "#fbc77f", "#f59e42", "#e0561d", "#a3200d"];
/** Colour cut-offs from the data itself (quartiles of the busy bays), so the map shows relative heat whatever the volume. */
export function hotThresholds(values: number[]): number[] {
  const v = values.filter((n) => n > 0).sort((a, b) => a - b);
  if (!v.length) return [];
  const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  return [q(0.25), q(0.5), q(0.75), q(0.93)];
}
export function hotColor(units: number, cuts: number[]): string {
  if (units <= 0) return "#ffffff";
  let i = 0;
  while (i < cuts.length && units > cuts[i]) i++;
  return HOT_RAMP[Math.min(i, HOT_RAMP.length - 1)];
}
export const hotText = (units: number, cuts: number[]) => (hotColor(units, cuts) === HOT_RAMP[4] ? "#ffffff" : "#111827");
