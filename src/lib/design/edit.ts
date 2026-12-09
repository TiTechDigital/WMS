import type { Align, Design, DesignElement, ElementType, Pages, Rotation, TableColumn } from "./types";
import { LIMITS, isDocKind, type Symbology } from "./types";
import { boundsOf, intersects, round, type Rect } from "./geometry";
import { newId } from "./defaults";
import { KIND_FIELDS } from "./fields";

const firstField = (d: Design) => KIND_FIELDS[d.kind][0];
const ref = (d: Design, fallback: string) => { const f = firstField(d); return f ? `{${f}}` : fallback; };
export const canAdd = (d: Design) => d.elements.length < LIMITS.elements;

export interface AddOptions { at?: { x: number; y: number }; text?: string; field?: string; symbology?: Symbology; data?: string; readable?: boolean; src?: string; w?: number; h?: number }

/** A new element of the given type, placed near `at` (or the top-left) and sized for the page. */
export function makeElement(d: Design, type: ElementType, o: AddOptions = {}): DesignElement {
  const id = newId(d.elements, type === "text" ? "t" : type === "barcode" ? "b" : type === "table" ? "tb" : "e");
  const doc = isDocKind(d.kind);
  const x = round(o.at?.x ?? 5), y = round(o.at?.y ?? 5);
  switch (type) {
    case "text": return { id, type, x, y, w: o.w ?? Math.min(d.page.w - 2, doc ? 70 : 60), h: o.h ?? (doc ? 6 : 8), text: o.field ? `{${o.field}}` : o.text ?? ref(d, "Text"), size: doc ? 4 : 5 };
    case "barcode": return { id, type, x, y, w: o.w ?? (doc ? 60 : Math.min(60, d.page.w - 10)), h: o.h ?? (doc ? 14 : 15), symbology: o.symbology ?? "code128", data: o.data ?? (o.field ? `{${o.field}}` : ref(d, "123456")), readable: o.readable ?? true };
    case "box": return { id, type, x, y, w: o.w ?? 30, h: o.h ?? 15, thickness: 0.4 };
    case "image": return { id, type, x, y, w: o.w ?? 25, h: o.h ?? 25, src: o.src ?? "", threshold: 128 };
    case "table": return { id, type, x: doc ? 12 : x, y, w: d.page.w - 24, h: Math.max(30, d.page.h - y - 40), columns: [
      { header: "SKU", field: "sku", w: 35 }, { header: "Description", field: "name", w: 90 }, { header: "Qty", field: "quantity", w: 20, align: "right" }] as TableColumn[], rowH: 7, size: 3.4, header: true, grid: true };
    case "rfid": return { id, type, x: 0, y: 0, gtin: "{gtin14}", serial: "{serial}", prefixDigits: 7 };
  }
}

export function addElement(d: Design, el: DesignElement): Design {
  if (!canAdd(d)) return d;
  return { ...d, elements: [...d.elements, el] };
}
export const removeElements = (d: Design, ids: string[]): Design => ({ ...d, elements: d.elements.filter((e) => !ids.includes(e.id) || e.locked) });
export function updateElements(d: Design, ids: string[], patch: Partial<DesignElement> | ((e: DesignElement) => Partial<DesignElement>)): Design {
  return { ...d, elements: d.elements.map((e) => (ids.includes(e.id) ? ({ ...e, ...(typeof patch === "function" ? patch(e) : patch) } as DesignElement) : e)) };
}
export function setPositions(d: Design, pos: Record<string, { x: number; y: number }>): Design {
  return { ...d, elements: d.elements.map((e) => (pos[e.id] && !e.locked ? { ...e, x: pos[e.id].x, y: pos[e.id].y } : e)) };
}
export function moveElements(d: Design, ids: string[], dx: number, dy: number): Design {
  return { ...d, elements: d.elements.map((e) => (ids.includes(e.id) && !e.locked ? { ...e, x: round(e.x + dx), y: round(e.y + dy) } : e)) };
}
/** Copies of elements with fresh ids, shifted a little so they are visible. Returns the new design and the ids of the copies. */
export function duplicateElements(d: Design, els: DesignElement[], offset = 3): { design: Design; ids: string[] } {
  let cur = d; const ids: string[] = [];
  for (const e of els) {
    if (!canAdd(cur)) break;
    const id = newId(cur.elements, e.type === "text" ? "t" : e.type === "barcode" ? "b" : "e");
    const copy = { ...structuredClone(e), id, x: round(e.x + offset), y: round(e.y + offset), locked: false } as DesignElement;
    if (e.type === "rfid") { copy.x = 0; copy.y = 0; }
    cur = { ...cur, elements: [...cur.elements, copy] }; ids.push(id);
  }
  return { design: cur, ids };
}

export type Order = "front" | "back" | "forward" | "backward";
/** Later elements are drawn on top. */
export function reorder(d: Design, ids: string[], how: Order): Design {
  const els = [...d.elements], sel = els.filter((e) => ids.includes(e.id)), rest = els.filter((e) => !ids.includes(e.id));
  if (!sel.length) return d;
  if (how === "front") return { ...d, elements: [...rest, ...sel] };
  if (how === "back") return { ...d, elements: [...sel, ...rest] };
  const out = [...els];
  const idx = (e: DesignElement) => out.indexOf(e);
  if (how === "forward") for (const e of [...sel].sort((a, b) => idx(b) - idx(a))) { const i = idx(e); if (i < out.length - 1 && !ids.includes(out[i + 1].id)) [out[i], out[i + 1]] = [out[i + 1], out[i]]; }
  else for (const e of [...sel].sort((a, b) => idx(a) - idx(b))) { const i = idx(e); if (i > 0 && !ids.includes(out[i - 1].id)) [out[i], out[i - 1]] = [out[i - 1], out[i]]; }
  return { ...d, elements: out };
}

/** Turn elements by 90°, each about its own centre. */
export function rotateElements(d: Design, ids: string[], by: 90 | -90 = 90): Design {
  return updateElements(d, ids, (e) => ({ rotation: ((((e.rotation ?? 0) + by + 360) % 360) as Rotation) }));
}
export function setAlign(d: Design, ids: string[], align: Align): Design {
  return updateElements(d, ids, (e) => (e.type === "text" ? { align } : {}));
}
export function setPages(d: Design, ids: string[], pages: Pages): Design { return updateElements(d, ids, { pages }); }

/** Elements whose on-page box meets the rectangle (drag-select). */
export function elementsIn(d: Design, rect: Rect): string[] {
  return d.elements.filter((e) => !e.hidden && e.type !== "rfid" && intersects(boundsOf(e), rect)).map((e) => e.id);
}
/** The topmost element under a point, if any. */
export function elementAt(d: Design, x: number, y: number): string | null {
  for (let i = d.elements.length - 1; i >= 0; i--) {
    const e = d.elements[i]; if (e.hidden || e.type === "rfid") continue;
    const b = boundsOf(e);
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return e.id;
  }
  return null;
}
/** Change the page size; with `scale`, move and size everything in proportion so the layout survives the new label stock. */
export function resizePage(d: Design, w: number, h: number, scale = false): Design {
  if (!scale) return { ...d, page: { w, h } };
  const fx = w / d.page.w, fy = h / d.page.h, f = Math.min(fx, fy);
  return { ...d, page: { w, h }, elements: d.elements.map((e) => {
    if (e.type === "rfid") return e;
    const n = { ...e, x: round(e.x * fx), y: round(e.y * fy), w: round(e.w * fx), h: round(e.h * fy) } as DesignElement;
    if (n.type === "text") n.size = round(n.size * f);
    if (n.type === "table") { n.size = round(n.size * f); n.rowH = round(n.rowH * fy); }
    return n;
  }) };
}
/** Keep elements inside the page, e.g. after the page got smaller. */
export function clampToPage(d: Design): Design {
  return { ...d, elements: d.elements.map((e) => {
    if (e.type === "rfid") return e;
    const b = boundsOf(e); let dx = 0, dy = 0;
    if (b.x + b.w > d.page.w) dx = d.page.w - b.w - b.x;
    if (b.y + b.h > d.page.h) dy = d.page.h - b.h - b.y;
    if (b.x + dx < 0) dx = -b.x;
    if (b.y + dy < 0) dy = -b.y;
    return dx || dy ? { ...e, x: round(e.x + dx), y: round(e.y + dy) } : e;
  }) };
}
export const LABEL_SIZES: { name: string; w: number; h: number }[] = [
  { name: "100 × 50 mm", w: 100, h: 50 }, { name: "100 × 150 mm (4×6 in)", w: 101.6, h: 152.4 }, { name: "100 × 100 mm", w: 100, h: 100 },
  { name: "80 × 50 mm", w: 80, h: 50 }, { name: "60 × 40 mm", w: 60, h: 40 }, { name: "50 × 25 mm", w: 50, h: 25 }, { name: "148 × 105 mm (A6)", w: 148, h: 105 },
];
export const DOC_SIZES: { name: string; w: number; h: number }[] = [{ name: "A4", w: 210, h: 297 }, { name: "A5", w: 148, h: 210 }, { name: "Letter", w: 215.9, h: 279.4 }];
