import type { DesignElement, Rotation } from "./types";

export interface Rect { x: number; y: number; w: number; h: number }
export const round = (n: number, d = 2) => { const f = 10 ** d; return Math.round(n * f) / f; };
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Width and height of an element before rotation. Elements without a box (an RFID tag) take no room. */
export function sizeOf(e: DesignElement): { w: number; h: number } {
  if (e.type === "rfid") return { w: e.w ?? 0, h: e.h ?? 0 };
  return { w: e.w, h: e.h };
}
/** The space an element takes on the page once rotated about its centre. */
export function boundsOf(e: DesignElement): Rect {
  const { w, h } = sizeOf(e);
  const r = (e.rotation ?? 0) as Rotation;
  if (r === 90 || r === 270) { const cx = e.x + w / 2, cy = e.y + h / 2; return { x: cx - h / 2, y: cy - w / 2, w: h, h: w }; }
  return { x: e.x, y: e.y, w, h };
}
export const union = (rs: Rect[]): Rect | null => {
  if (!rs.length) return null;
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Round to the nearest grid line; a grid of 0 leaves the value alone. */
export const snap = (v: number, grid: number) => (grid > 0 ? round(Math.round(v / grid) * grid) : round(v));

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const MIN_SIZE = 1;

/**
 * Resize a box by dragging one of its handles by (dx, dy) in page millimetres (already in the page's frame, so a rotated element resizes
 * along the screen axes of its bounding box). `keepRatio` keeps the shape when a corner is dragged. The opposite edge stays put.
 */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, opts: { grid?: number; keepRatio?: boolean; min?: number } = {}): Rect {
  const min = opts.min ?? MIN_SIZE, g = opts.grid ?? 0;
  let { x, y, w, h } = r;
  let x1 = x + w, y1 = y + h;
  if (handle.includes("w")) x = Math.min(snap(x + dx, g), x1 - min);
  if (handle.includes("e")) x1 = Math.max(snap(x1 + dx, g), x + min);
  if (handle.includes("n")) y = Math.min(snap(y + dy, g), y1 - min);
  if (handle.includes("s")) y1 = Math.max(snap(y1 + dy, g), y + min);
  w = x1 - x; h = y1 - y;
  if (opts.keepRatio && handle.length === 2 && r.w > 0 && r.h > 0) {
    const ratio = r.w / r.h;
    const nw = Math.max(w, h * ratio), nh = nw / ratio;
    if (handle.includes("w")) x = x1 - nw;
    if (handle.includes("n")) y = y1 - nh;
    w = nw; h = nh;
  }
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

/** The new top-left of an element moved by (dx, dy), snapped on its own top-left corner. */
export const moveBy = (e: { x: number; y: number }, dx: number, dy: number, grid = 0) => ({ x: snap(e.x + dx, grid), y: snap(e.y + dy, grid) });

export type AlignTo = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
/** Align elements to each other (two or more) or to the page (one). Returns the new x/y per element id. */
export function alignElements(els: DesignElement[], to: AlignTo, page?: { w: number; h: number }): Record<string, { x: number; y: number }> {
  const bs = els.map((e) => ({ e, b: boundsOf(e) }));
  const frame = bs.length === 1 && page ? { x: 0, y: 0, w: page.w, h: page.h } : union(bs.map((x) => x.b));
  const out: Record<string, { x: number; y: number }> = {};
  if (!frame) return out;
  for (const { e, b } of bs) {
    let dx = 0, dy = 0;
    if (to === "left") dx = frame.x - b.x;
    if (to === "hcenter") dx = frame.x + frame.w / 2 - (b.x + b.w / 2);
    if (to === "right") dx = frame.x + frame.w - (b.x + b.w);
    if (to === "top") dy = frame.y - b.y;
    if (to === "vcenter") dy = frame.y + frame.h / 2 - (b.y + b.h / 2);
    if (to === "bottom") dy = frame.y + frame.h - (b.y + b.h);
    out[e.id] = { x: round(e.x + dx), y: round(e.y + dy) };
  }
  return out;
}
/** Space three or more elements evenly along an axis, keeping the outer two where they are. */
export function distributeElements(els: DesignElement[], axis: "h" | "v"): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  if (els.length < 3) return out;
  const bs = els.map((e) => ({ e, b: boundsOf(e) })).sort((p, q) => (axis === "h" ? p.b.x - q.b.x : p.b.y - q.b.y));
  const first = bs[0].b, last = bs[bs.length - 1].b;
  const total = bs.reduce((s, { b }) => s + (axis === "h" ? b.w : b.h), 0);
  const span = axis === "h" ? last.x + last.w - first.x : last.y + last.h - first.y;
  const gap = (span - total) / (bs.length - 1);
  let pos = axis === "h" ? first.x : first.y;
  for (const { e, b } of bs) {
    const d = pos - (axis === "h" ? b.x : b.y);
    out[e.id] = axis === "h" ? { x: round(e.x + d), y: e.y } : { x: e.x, y: round(e.y + d) };
    pos += (axis === "h" ? b.w : b.h) + gap;
  }
  return out;
}

/** An element's own x/y/w/h from a new on-page box (the inverse of boundsOf): a rotated element swaps width and height. */
export function fromBounds(e: DesignElement, nb: Rect): { x: number; y: number; w: number; h: number } {
  const r = (e.rotation ?? 0) as Rotation;
  const cx = nb.x + nb.w / 2, cy = nb.y + nb.h / 2;
  const w = r === 90 || r === 270 ? nb.h : nb.w, h = r === 90 || r === 270 ? nb.w : nb.h;
  return { x: round(cx - w / 2), y: round(cy - h / 2), w: round(w), h: round(h) };
}

export interface Guide { axis: "x" | "y"; at: number }
/**
 * Snap a box that is being dragged to the page edges and centre and to the edges and centres of the other elements, within `tol` millimetres.
 * Returns the correction to add to the move and the guide lines to draw.
 */
export function snapToGuides(box: Rect, others: Rect[], page: { w: number; h: number }, tol: number): { dx: number; dy: number; guides: Guide[] } {
  const xs = [0, page.w / 2, page.w], ys = [0, page.h / 2, page.h];
  for (const o of others) { xs.push(o.x, o.x + o.w / 2, o.x + o.w); ys.push(o.y, o.y + o.h / 2, o.y + o.h); }
  const mine = (a: number, size: number) => [a, a + size / 2, a + size];
  const best = (vals: number[], targets: number[]) => {
    let d = Infinity, at = 0;
    for (const v of vals) for (const t of targets) { const k = t - v; if (Math.abs(k) < Math.abs(d)) { d = k; at = t; } }
    return Math.abs(d) <= tol ? { d, at } : null;
  };
  const bx = best(mine(box.x, box.w), xs), by = best(mine(box.y, box.h), ys);
  const guides: Guide[] = [];
  if (bx) guides.push({ axis: "x", at: bx.at });
  if (by) guides.push({ axis: "y", at: by.at });
  return { dx: bx?.d ?? 0, dy: by?.d ?? 0, guides };
}
