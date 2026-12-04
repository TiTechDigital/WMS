"use client";

import * as React from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import { Hint } from "@/components/ui/tooltip";
import { bayAt, bayKey, bayRect, heat, heatText, HANDLES, hitTest, moveItem, newItem, rackBays, rackHorizontal, rectFrom, resizeItem, sortedForDrawing, typeInfo, type BayInfo, type Handle, type PlanItem, type StorageType } from "@/lib/domain/floor-plan";

export type Tool = "select" | "zone" | "rack" | "wall" | "label";

interface Props {
  settings: { widthM: number; heightM: number; gridM: number };
  items: PlanItem[];
  editing: boolean;
  tool: Tool;
  rackType: StorageType;
  selectedId: string | null;
  selectedBay: { itemId: string; bay: number } | null;
  bays: Map<string, BayInfo>;
  highlight: Set<string> | null;
  problemIds: Set<string>;
  onSelect: (id: string | null) => void;
  onBayClick: (itemId: string, bay: number) => void;
  /** While dragging: show this, but do not add an undo step yet. */
  onPreview: (items: PlanItem[]) => void;
  /** The gesture finished: this is the new drawing. */
  onCommit: (items: PlanItem[], selectId?: string) => void;
  onToolDone: () => void;
}

type Gesture =
  | { type: "pan"; sx: number; sy: number; tx: number; ty: number; moved: boolean }
  | { type: "move"; id: string; start: { x: number; y: number }; from: PlanItem; moved: boolean }
  | { type: "resize"; id: string; handle: Handle; start: { x: number; y: number }; from: PlanItem }
  | { type: "draw"; start: { x: number; y: number }; rect: { x: number; y: number; w: number; h: number } };

const HANDLE_POS: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const CURSOR: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

export function PlanCanvas(p: Props) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 800, h: 520 });
  const [view, setView] = React.useState<{ k: number; tx: number; ty: number } | null>(null);
  const [draft, setDraft] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [cursor, setCursor] = React.useState<{ x: number; y: number } | null>(null);
  const gesture = React.useRef<Gesture | null>(null);
  const itemsRef = React.useRef(p.items);
  itemsRef.current = p.items;
  const W = p.settings.widthM, H = p.settings.heightM, grid = p.settings.gridM;

  const fitView = React.useCallback((s = size) => {
    const k = Math.max(0.5, Math.min((s.w - 32) / W, (s.h - 32) / H));
    setView({ k, tx: (s.w - W * k) / 2, ty: (s.h - H * k) / 2 });
  }, [size, W, H]);

  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const next = { w: Math.max(200, r.width), h: Math.max(200, r.height) };
      setSize(next);
      setView((v) => v ?? (() => { const k = Math.max(0.5, Math.min((next.w - 32) / W, (next.h - 32) / H)); return { k, tx: (next.w - W * k) / 2, ty: (next.h - H * k) / 2 }; })());
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);
  // A different plan (another site, or the canvas was resized) starts fitted.
  const fitRef = React.useRef(fitView);
  fitRef.current = fitView;
  React.useEffect(() => { fitRef.current(); }, [W, H]);

  const v = view ?? { k: 1, tx: 0, ty: 0 };
  const toMeters = React.useCallback((cx: number, cy: number) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: (cx - r.left - v.tx) / v.k, y: (cy - r.top - v.ty) / v.k };
  }, [v.k, v.tx, v.ty]);

  // Wheel zoom around the pointer. Needs a non-passive listener to stop the page scrolling.
  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      setView((cur) => {
        if (!cur) return cur;
        const k = Math.min(160, Math.max(0.5, cur.k * Math.exp(-e.deltaY * 0.0015)));
        const f = k / cur.k;
        return { k, tx: sx - (sx - cur.tx) * f, ty: sy - (sy - cur.ty) * f };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (f: number) => setView((cur) => {
    if (!cur) return cur;
    const k = Math.min(160, Math.max(0.5, cur.k * f));
    const sx = size.w / 2, sy = size.h / 2;
    return { k, tx: sx - (sx - cur.tx) * (k / cur.k), ty: sy - (sy - cur.ty) * (k / cur.k) };
  });

  const replace = (id: string, next: PlanItem) => itemsRef.current.map((i) => (i.id === id ? next : i));
  const bounds = { w: W, h: H };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const m = toMeters(e.clientX, e.clientY);
    const handle = (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle") as Handle | null;
    const sel = p.items.find((i) => i.id === p.selectedId);
    if (p.editing && handle && sel) { gesture.current = { type: "resize", id: sel.id, handle, start: m, from: sel }; return; }
    if (p.editing && p.tool !== "select") { gesture.current = { type: "draw", start: m, rect: { x: m.x, y: m.y, w: 0, h: 0 } }; return; }
    const hit = hitTest(p.items, m.x, m.y, 3 / v.k);
    if (hit) {
      p.onSelect(hit.id);
      if (!p.editing && hit.kind === "rack") { const bay = bayAt(hit, m.x, m.y); if (bay) p.onBayClick(hit.id, bay); }
      if (p.editing) gesture.current = { type: "move", id: hit.id, start: m, from: hit, moved: false };
      return;
    }
    gesture.current = { type: "pan", sx: e.clientX, sy: e.clientY, tx: v.tx, ty: v.ty, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const m = toMeters(e.clientX, e.clientY);
    setCursor(m);
    const g = gesture.current;
    if (!g) return;
    if (g.type === "pan") {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      setView((cur) => (cur ? { ...cur, tx: g.tx + dx, ty: g.ty + dy } : cur));
    } else if (g.type === "move") {
      const dx = m.x - g.start.x, dy = m.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * v.k < 3) return;
      g.moved = true;
      p.onPreview(replace(g.id, moveItem(g.from, dx, dy, grid, bounds)));
    } else if (g.type === "resize") {
      p.onPreview(replace(g.id, resizeItem(g.from, g.handle, m.x - g.start.x, m.y - g.start.y, grid, bounds)));
    } else if (g.type === "draw") {
      const rect = rectFrom(g.start, m, grid, bounds);
      g.rect = rect;
      setDraft(rect);
    }
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    gesture.current = null;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    if (!g) return;
    if (g.type === "pan") { if (!g.moved) p.onSelect(null); return; }
    if (g.type === "move") { if (g.moved) p.onCommit(itemsRef.current); return; }
    if (g.type === "resize") { p.onCommit(itemsRef.current); return; }
    // Drawing a new shape.
    setDraft(null);
    const r = g.rect;
    const m = toMeters(e.clientX, e.clientY);
    let rect = r;
    if (p.tool === "label") rect = { x: Math.min(m.x, W - 6), y: Math.min(m.y, H - 1.5), w: 6, h: 1.5 };
    else if (p.tool === "wall") rect = r.w >= r.h ? { ...r, h: 0.3, w: Math.max(r.w, 0.3) } : { ...r, w: 0.3, h: Math.max(r.h, 0.3) };
    else if (r.w < 1 || r.h < 0.5) { p.onToolDone(); return; }
    if (p.tool === "rack") { const info = typeInfo(p.rackType); if (Math.max(rect.w, rect.h) < info.bayW * 0.9) { p.onToolDone(); return; } }
    const item = newItem(p.tool as PlanItem["kind"], rect, itemsRef.current, p.rackType);
    p.onCommit([...itemsRef.current, item], item.id);
    p.onToolDone();
  };

  const fs = (meters: number) => Math.max(meters, 11 / v.k);
  const sel = p.items.find((i) => i.id === p.selectedId) ?? null;
  const showGrid = p.editing && grid * v.k >= 7;
  const toolCursor = p.editing && p.tool !== "select" ? "crosshair" : "default";

  return (
    <div ref={wrap} className="relative h-[min(68vh,640px)] min-h-[360px] overflow-hidden rounded-md border bg-[#eef0f3]" style={{ cursor: toolCursor }} data-testid="plan-canvas">
      <svg className="size-full touch-none select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerLeave={() => setCursor(null)} role="img" aria-label="Warehouse floor plan">
        <defs>
          <pattern id="plan-grid" width={grid} height={grid} patternUnits="userSpaceOnUse"><path d={`M ${grid} 0 L 0 0 0 ${grid}`} fill="none" stroke="#e2e8f0" strokeWidth={1} vectorEffect="non-scaling-stroke" /></pattern>
          <pattern id="plan-empty" width="0.5" height="0.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.5" height="0.5" fill="#fff" /><line x1="0" y1="0" x2="0" y2="0.5" stroke="#e5e7eb" strokeWidth="0.12" /></pattern>
          <pattern id="plan-blocked" width="0.4" height="0.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.4" height="0.4" fill="#fee2e2" /><line x1="0" y1="0" x2="0" y2="0.4" stroke="#ef4444" strokeWidth="0.12" /></pattern>
        </defs>
        <g transform={`translate(${v.tx} ${v.ty}) scale(${v.k})`}>
          <rect x={0} y={0} width={W} height={H} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {showGrid && <rect x={0} y={0} width={W} height={H} fill="url(#plan-grid)" pointerEvents="none" />}

          {sortedForDrawing(p.items).map((i) => {
            const selected = i.id === p.selectedId;
            const bad = p.problemIds.has(i.id);
            if (i.kind === "zone") {
              const color = String(i.props.color ?? "#64748b");
              return (
                <g key={i.id}>
                  <rect x={i.x} y={i.y} width={i.w} height={i.h} fill={`${color}14`} stroke={bad ? "#dc2626" : selected ? "#111827" : color} strokeWidth={selected ? 2 : 1.2} strokeDasharray={selected ? undefined : "6 4"} vectorEffect="non-scaling-stroke" rx={0.4} />
                  <text x={i.x + 0.6} y={i.y + fs(1.1) * 1.05} fontSize={fs(1.1)} fontWeight={600} fill={color} pointerEvents="none">{i.label}{i.props.temperature ? ` · ${String(i.props.temperature)}` : ""}</text>
                </g>
              );
            }
            if (i.kind === "wall") return <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} fill={bad ? "#dc2626" : "#334155"} stroke={selected ? "#2563eb" : "none"} strokeWidth={2} vectorEffect="non-scaling-stroke" />;
            if (i.kind === "label") return <text key={i.id} x={i.x} y={i.y + fs(Number(i.props.size) || 1.2)} fontSize={fs(Number(i.props.size) || 1.2)} fill="#111827" fontWeight={500} textDecoration={selected ? "underline" : undefined} pointerEvents="none">{i.label}</text>;
            // Rack: one cell per bay, coloured by how full it is.
            const n = rackBays(i), horiz = rackHorizontal(i);
            return (
              <g key={i.id}>
                {range(n).map((bay) => {
                  const r = bayRect(i, bay);
                  const key = bayKey(i.id, bay);
                  const info = p.bays.get(key);
                  const hit = p.highlight?.has(key), dim = p.highlight && !hit;
                  const blocked = info?.locations.some((l) => l.location.status === "blocked");
                  const chosen = p.selectedBay?.itemId === i.id && p.selectedBay.bay === bay;
                  const px = (horiz ? r.w : r.h) * v.k;
                  return (
                    <g key={bay} opacity={dim ? 0.25 : 1}>
                      <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={blocked ? "url(#plan-blocked)" : info ? heat(info.pct) : "url(#plan-empty)"} stroke={hit ? "#eb6834" : chosen ? "#111827" : "#475569"} strokeWidth={hit || chosen ? 2.4 : 0.8} vectorEffect="non-scaling-stroke">
                        <title>{info ? `${String(i.props.prefix)} · bay ${bay} · ${Math.round(info.pct)}% full (${info.occupied}/${info.capacity})` : `${String(i.props.prefix)} · bay ${bay} · no locations yet`}</title>
                      </rect>
                      {px > 22 && Math.min(r.w, r.h) * v.k > 9 && <text x={r.x + r.w / 2} y={r.y + r.h / 2} fontSize={fs(0.5)} textAnchor="middle" dominantBaseline="central" fill={info ? heatText(info.pct) : "#94a3b8"} pointerEvents="none">{bay}</text>}
                    </g>
                  );
                })}
                <rect x={i.x} y={i.y} width={i.w} height={i.h} fill="none" stroke={bad ? "#dc2626" : selected ? "#2563eb" : "#1e293b"} strokeWidth={selected || bad ? 2.4 : 1.2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                {v.k >= 5 && <text x={i.x} y={i.y - 0.25} fontSize={fs(0.7)} fontWeight={600} fill="#1e293b" pointerEvents="none">{String(i.props.prefix)}</text>}
              </g>
            );
          })}

          {draft && <rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} fill="#2563eb22" stroke="#2563eb" strokeDasharray="5 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />}

          {p.editing && sel && sel.kind !== "label" && HANDLES.map((h) => {
            const s = 9 / v.k;
            const [fx, fy] = HANDLE_POS[h];
            return <rect key={h} data-handle={h} x={sel.x + sel.w * fx - s / 2} y={sel.y + sel.h * fy - s / 2} width={s} height={s} fill="#fff" stroke="#2563eb" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ cursor: CURSOR[h] }} />;
          })}
        </g>
      </svg>

      <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md border bg-surface p-0.5 shadow-card">
        <Hint label="Zoom out"><button className="rounded p-1.5 hover:bg-accent" onClick={() => zoomBy(1 / 1.3)} aria-label="Zoom out"><Minus className="size-3.5" /></button></Hint>
        <Hint label="Zoom in"><button className="rounded p-1.5 hover:bg-accent" onClick={() => zoomBy(1.3)} aria-label="Zoom in"><Plus className="size-3.5" /></button></Hint>
        <Hint label="Fit the whole plan"><button className="rounded p-1.5 hover:bg-accent" onClick={() => fitView()} aria-label="Fit plan to screen"><Maximize2 className="size-3.5" /></button></Hint>
      </div>
      <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-surface/90 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
        {cursor && cursor.x >= 0 && cursor.x <= W && cursor.y >= 0 && cursor.y <= H ? `${cursor.x.toFixed(1)} m, ${cursor.y.toFixed(1)} m · ` : ""}{W} × {H} m · {Math.round(v.k * 100) / 100} px/m
      </div>
    </div>
  );
}
