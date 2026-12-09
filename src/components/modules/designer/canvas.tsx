"use client";
import * as React from "react";
import {
  boundsOf, elementsIn, fromBounds, HANDLES, moveElements, renderSvg, resizeRect, snap, snapToGuides, union, updateElements,
  type Design, type DesignElement, type Guide, type Handle, type PrintData, type Rect,
} from "@/lib/design";
import { cn } from "@/lib/utils";

export interface DropPayload { type?: string; field?: string; format?: string; symbology?: string }
export const DND_TYPE = "application/x-stokka-design";

const CURSOR: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
const POS: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };

interface Drag { kind: "move" | "resize" | "marquee"; startX: number; startY: number; orig: Design; ids: string[]; handle?: Handle; startBounds?: Rect; moved: boolean; id: number; base?: string[] }

/** The page being designed. The picture underneath is the real renderer; boxes on top carry the mouse. */
export function Canvas({ design, data, sel, onSelect, onChange, zoom, grid, snapOn, page = 1, onDrop }: {
  design: Design; data: PrintData; sel: string[]; onSelect: (ids: string[]) => void; onChange: (d: Design, mergeKey?: string) => void;
  zoom: number; grid: number; snapOn: boolean; page?: number; onDrop?: (p: DropPayload, at: { x: number; y: number }) => void;
}) {
  const pageRef = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<Drag | null>(null);
  const counter = React.useRef(0);
  const [guides, setGuides] = React.useState<Guide[]>([]);
  const [marquee, setMarquee] = React.useState<Rect | null>(null);
  const svg = React.useMemo(() => { try { return renderSvg(design, data, { page, editor: true }); } catch { return ""; } }, [design, data, page]);
  const W = design.page.w * zoom, H = design.page.h * zoom;

  const toMm = (e: { clientX: number; clientY: number }) => { const r = pageRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }; };

  const begin = (e: React.PointerEvent, d: Omit<Drag, "startX" | "startY" | "moved" | "id" | "orig">) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { ...d, startX: e.clientX, startY: e.clientY, orig: design, moved: false, id: ++counter.current };
  };

  const onElDown = (e: React.PointerEvent, el: DesignElement) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    let ids = sel;
    if (e.shiftKey) ids = sel.includes(el.id) ? sel.filter((i) => i !== el.id) : [...sel, el.id];
    else if (!sel.includes(el.id)) ids = [el.id];
    onSelect(ids);
    if (!e.shiftKey && !el.locked) begin(e, { kind: "move", ids });
  };
  const onHandleDown = (e: React.PointerEvent, el: DesignElement, handle: Handle) => {
    e.stopPropagation();
    begin(e, { kind: "resize", ids: [el.id], handle, startBounds: boundsOf(el) });
  };
  const onPageDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = toMm(e);
    if (!e.shiftKey) onSelect([]);
    begin(e, { kind: "marquee", ids: [], startBounds: { x: p.x, y: p.y, w: 0, h: 0 }, base: e.shiftKey ? sel : [] });
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = (e.clientX - d.startX) / zoom, dy = (e.clientY - d.startY) / zoom;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3) return;
    d.moved = true;
    const key = `drag${d.id}`;
    if (d.kind === "move") {
      const els = d.orig.elements.filter((x) => d.ids.includes(x.id) && !x.locked && x.type !== "rfid");
      const box = union(els.map(boundsOf)); if (!box) return;
      let mx = dx, my = dy;
      if (snapOn && !e.altKey) {
        if (grid > 0) { mx = snap(box.x + dx, grid) - box.x; my = snap(box.y + dy, grid) - box.y; }
        const others = d.orig.elements.filter((x) => !d.ids.includes(x.id) && !x.hidden && x.type !== "rfid").map(boundsOf);
        const s = snapToGuides({ ...box, x: box.x + mx, y: box.y + my }, others, d.orig.page, 4 / zoom);
        mx += s.dx; my += s.dy; setGuides(s.guides);
      } else setGuides([]);
      onChange(moveElements(d.orig, d.ids, mx, my), key);
    } else if (d.kind === "resize" && d.startBounds && d.handle) {
      const el = d.orig.elements.find((x) => x.id === d.ids[0]); if (!el) return;
      const nb = resizeRect(d.startBounds, d.handle, dx, dy, { grid: snapOn && !e.altKey ? grid : 0, keepRatio: el.type === "image" ? !e.shiftKey : e.shiftKey });
      onChange(updateElements(d.orig, [el.id], fromBounds(el, nb)), key);
    } else if (d.kind === "marquee" && d.startBounds) {
      const p = toMm(e), s = d.startBounds;
      const r = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) };
      setMarquee(r);
      const hit = elementsIn(d.orig, r);
      onSelect([...new Set([...(d.base ?? []), ...hit])]);
    }
  };
  const end = () => { drag.current = null; setGuides([]); setMarquee(null); };

  const single = sel.length === 1 ? design.elements.find((e) => e.id === sel[0]) : null;
  const gridPx = grid * zoom;

  return (
    <div
      ref={pageRef}
      data-testid="design-page"
      className="relative select-none bg-white shadow-card ring-1 ring-border"
      style={{ width: W, height: H, backgroundImage: grid > 0 && gridPx >= 6 ? `linear-gradient(to right, rgba(59,130,246,.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(59,130,246,.12) 1px, transparent 1px)` : undefined, backgroundSize: grid > 0 ? `${gridPx}px ${gridPx}px` : undefined, touchAction: "none" }}
      onPointerDown={onPageDown} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }}
      onDrop={(e) => { const raw = e.dataTransfer.getData(DND_TYPE); if (!raw) return; e.preventDefault(); try { onDrop?.(JSON.parse(raw) as DropPayload, toMm(e)); } catch { /* not ours */ } }}
    >
      <div className="pointer-events-none absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      {design.elements.map((el) => {
        if (el.hidden || el.type === "rfid") return null;
        const b = boundsOf(el), on = sel.includes(el.id);
        return (
          <div
            key={el.id}
            data-el={el.id}
            role="button"
            aria-label={`${el.name ?? el.type} ${el.id}`}
            aria-pressed={on}
            className={cn("absolute", on ? "outline outline-2 outline-primary" : "hover:outline hover:outline-1 hover:outline-primary/60", el.locked ? "cursor-not-allowed" : "cursor-move")}
            style={{ left: b.x * zoom, top: b.y * zoom, width: b.w * zoom, height: b.h * zoom }}
            onPointerDown={(e) => onElDown(e, el)}
          />
        );
      })}
      {single && !single.locked && single.type !== "rfid" && (() => {
        const b = boundsOf(single);
        return HANDLES.map((h) => (
          <div
            key={h} data-handle={h}
            className="absolute z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-primary bg-white"
            style={{ left: (b.x + b.w * POS[h][0]) * zoom, top: (b.y + b.h * POS[h][1]) * zoom, cursor: CURSOR[h] }}
            onPointerDown={(e) => onHandleDown(e, single, h)}
          />
        ));
      })()}
      {guides.map((g, i) => <div key={i} className="pointer-events-none absolute z-10 bg-pink-500" style={g.axis === "x" ? { left: g.at * zoom, top: 0, width: 1, height: H } : { top: g.at * zoom, left: 0, height: 1, width: W }} />)}
      {marquee && <div className="pointer-events-none absolute z-10 border border-primary bg-primary/10" style={{ left: marquee.x * zoom, top: marquee.y * zoom, width: marquee.w * zoom, height: marquee.h * zoom }} />}
    </div>
  );
}

/** Millimetre scale along the top or left edge of the page. */
export function Ruler({ length, zoom, vertical }: { length: number; zoom: number; vertical?: boolean }) {
  const step = zoom >= 6 ? 5 : zoom >= 3 ? 10 : 20;
  const marks: number[] = [];
  for (let i = 0; i <= length; i += step) marks.push(i);
  const size = length * zoom;
  return (
    <div aria-hidden className={cn("relative shrink-0 bg-surface text-[9px] text-muted-foreground", vertical ? "w-5" : "h-5")} style={vertical ? { height: size } : { width: size }}>
      {marks.map((m) => (
        <div key={m} className="absolute" style={vertical ? { top: m * zoom, right: 0, height: 1, width: m % 10 === 0 ? 8 : 4, background: "currentColor" } : { left: m * zoom, bottom: 0, width: 1, height: m % 10 === 0 ? 8 : 4, background: "currentColor" }}>
          {m % 10 === 0 && <span className="absolute" style={vertical ? { right: 10, top: -5 } : { left: 2, bottom: 6 }}>{m}</span>}
        </div>
      ))}
    </div>
  );
}
