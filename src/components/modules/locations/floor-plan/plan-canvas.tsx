"use client";

import * as React from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import { Hint } from "@/components/ui/tooltip";
import {
  bayAt, bayKey, bayRect, bbox, heat, heatText, hotColor, hotText, HANDLES, hitTest, inBand, intersects, moveMany, newItem, rackBays, rackHorizontal, rectFrom, resizeItem, sortedForDrawing, typeInfo,
  type BayInfo, type Handle, type PlanItem, type Rect, type StorageType,
} from "@/lib/domain/floor-plan";
import { t as tr, tx } from "@/lib/i18n";

export type Tool = "select" | "hand" | "zone" | "rack" | "wall" | "door" | "column" | "label";
export type HeatMode = "occupancy" | "activity";
export interface RackTotals { pct: number; occupied: number; capacity: number; placed: number }
export interface View { k: number; tx: number; ty: number }

interface Props {
  settings: { widthM: number; heightM: number; gridM: number };
  items: PlanItem[];
  editing: boolean;
  tool: Tool;
  rackType: StorageType;
  selectedIds: ReadonlySet<string>;
  selectedBay: { itemId: string; bay: number } | null;
  bays: Map<string, BayInfo>;
  racks: Map<string, RackTotals>;
  mode: HeatMode;
  /** Units picked per bay (key "item|bay") and the colour cut-offs, for the activity map. */
  activity: Map<string, number> | null;
  cuts: number[];
  highlight: Set<string> | null;
  problemIds: Set<string>;
  background: { url: string; x: number; y: number; w: number; h: number; opacity: number } | null;
  /** Fly the view to this rectangle whenever `key` changes. */
  focus: { rect: Rect; key: number } | null;
  tall: boolean;
  onSelect: (ids: string[]) => void;
  onBayClick: (itemId: string, bay: number) => void;
  /** While dragging: show this, but do not add an undo step yet. */
  onPreview: (items: PlanItem[]) => void;
  /** The gesture finished: this is the new drawing. */
  onCommit: (items: PlanItem[], selectIds?: string[]) => void;
  onToolDone: () => void;
}

type Pt = { x: number; y: number };
type Gesture =
  | { type: "pan"; sx: number; sy: number; tx: number; ty: number; moved: boolean }
  | { type: "move"; ids: Set<string>; start: Pt; from: PlanItem[]; moved: boolean }
  | { type: "resize"; id: string; handle: Handle; start: Pt; from: PlanItem }
  | { type: "marquee"; start: Pt; sx: number; sy: number; add: boolean; band: Rect }
  | { type: "draw"; start: Pt; rect: Rect }
  | { type: "pinch"; d0: number; k0: number; mid0: { x: number; y: number }; tx0: number; ty0: number };

const HANDLE_POS: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const CURSOR: Record<Handle, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const K_MIN = 0.02, K_MAX = 200;
const DOOR_COLOR: Record<string, string> = { dock: "#2563eb", gate: "#16a34a", exit: "#dc2626" };
const HALO = { paintOrder: "stroke" as const, stroke: "#ffffffd9", strokeLinejoin: "round" as const };

/* ───────────────────────── The drawing itself ─────────────────────────
 * Memoised: moving the mouse or the pointer position never redraws it. Only what is on screen is drawn, and a rack whose
 * bays would be smaller than a few pixels is drawn as one block, so a plan of thousands of racks stays smooth. */

interface LayerProps {
  W: number; H: number; items: PlanItem[]; view: View; size: { w: number; h: number };
  selectedIds: ReadonlySet<string>; selectedBay: { itemId: string; bay: number } | null;
  bays: Map<string, BayInfo>; racks: Map<string, RackTotals>; mode: HeatMode; activity: Map<string, number> | null; cuts: number[];
  highlight: Set<string> | null; problemIds: Set<string>;
}

const Layers = React.memo(function Layers(p: LayerProps) {
  const { view: v, W, H } = p;
  const fs = (m: number) => Math.max(m, 11 / v.k);
  const margin = 40 / v.k;
  const vis: Rect = { x: -v.tx / v.k - margin, y: -v.ty / v.k - margin, w: p.size.w / v.k + 2 * margin, h: p.size.h / v.k + 2 * margin };
  const shown = sortedForDrawing(p.items).filter((i) => intersects(i, vis));
  const activity = p.mode === "activity";

  return (
    <>
      {shown.map((i) => {
        const selected = p.selectedIds.has(i.id);
        const bad = p.problemIds.has(i.id);
        const wPx = i.w * v.k, hPx = i.h * v.k;
        if (i.kind === "zone") {
          const color = String(i.props.color ?? "#64748b");
          const room = Math.min(wPx, hPx);
          return (
            <g key={i.id}>
              <rect x={i.x} y={i.y} width={i.w} height={i.h} fill={`${color}12`} stroke={bad ? "#dc2626" : selected ? "#111827" : color} strokeWidth={selected ? 2 : 1.2} strokeDasharray={selected || room < 40 ? undefined : "6 4"} vectorEffect="non-scaling-stroke" rx={Math.min(0.5, i.w / 8)} />
              {wPx > 70 && hPx > 24 && <text x={i.x + 0.7} y={i.y + fs(1.1) * 1.1} fontSize={fs(1.1)} fontWeight={700} fill={color} {...HALO} strokeWidth={3 / v.k} pointerEvents="none">{tx(i.label)}{i.props.temperature ? ` · ${String(i.props.temperature)}` : ""}</text>}
            </g>
          );
        }
        if (i.kind === "wall") return <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} fill={bad ? "#dc2626" : "#334155"} stroke={selected ? "#2563eb" : "none"} strokeWidth={2} vectorEffect="non-scaling-stroke" />;
        if (i.kind === "column") return <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} fill="#475569" stroke={selected ? "#2563eb" : "#1e293b"} strokeWidth={selected ? 2 : 0.8} vectorEffect="non-scaling-stroke" />;
        if (i.kind === "door") {
          const c = DOOR_COLOR[String(i.props.type ?? "dock")] ?? "#2563eb";
          const horiz = i.w >= i.h;
          return (
            <g key={i.id}>
              <rect x={i.x} y={i.y} width={i.w} height={i.h} fill={c} stroke={selected ? "#111827" : "#fff"} strokeWidth={selected ? 2 : 0.8} vectorEffect="non-scaling-stroke" rx={0.1} />
              {(horiz ? wPx : hPx) > 46 && v.k >= 2 && <text x={i.x + i.w / 2} y={horiz ? i.y + i.h + fs(0.7) * 1.05 : i.y - 0.3} fontSize={fs(0.7)} textAnchor="middle" fontWeight={600} fill={c} {...HALO} strokeWidth={3 / v.k} pointerEvents="none">{tx(i.label)}</text>}
            </g>
          );
        }
        if (i.kind === "label") return <text key={i.id} x={i.x} y={i.y + fs(Number(i.props.size) || 1.2)} fontSize={fs(Number(i.props.size) || 1.2)} fill="#111827" fontWeight={600} textDecoration={selected ? "underline" : undefined} {...HALO} strokeWidth={3 / v.k} pointerEvents="none">{tx(i.label)}</text>;

        /* Rack */
        const n = rackBays(i), horiz = rackHorizontal(i);
        const outline = bad ? "#dc2626" : selected ? "#2563eb" : "#1e293b";
        const bayPx = (horiz ? wPx : hPx) / n;
        const depthPx = horiz ? hPx : wPx;
        if (wPx < 1.5 && hPx < 1.5) return null;
        if (bayPx < 5 || depthPx < 2.5) {
          // Too small to tell the bays apart: one block, coloured by the rack as a whole.
          const t = p.racks.get(i.id);
          let fill = "#f1f5f9";
          if (activity) { let sum = 0; for (let b = 1; b <= n; b++) sum += p.activity?.get(bayKey(i.id, b)) ?? 0; fill = sum > 0 ? hotColor(sum / n, p.cuts) : "#ffffff"; }
          else if (t) fill = heat(t.pct);
          const name = String(i.props.prefix ?? "");
          return (
            <g key={i.id}>
              <rect x={i.x} y={i.y} width={i.w} height={i.h} fill={fill} stroke={outline} strokeWidth={selected || bad ? 2.2 : 0.8} vectorEffect="non-scaling-stroke" />
              {(horiz ? wPx : hPx) > 46 && depthPx > 7 && <text x={i.x + i.w / 2} y={i.y + i.h / 2} fontSize={Math.min(fs(0.6), Math.min(i.w, i.h) * 0.8)} textAnchor="middle" dominantBaseline="central" fill="#1e293b" pointerEvents="none">{name}</text>}
            </g>
          );
        }
        return (
          <g key={i.id}>
            {range(n).map((bay) => {
              const r = bayRect(i, bay);
              const key = bayKey(i.id, bay);
              const info = p.bays.get(key);
              const units = p.activity?.get(key) ?? 0;
              const hit = p.highlight?.has(key), dim = p.highlight && !hit;
              const blocked = info?.locations.some((l) => l.location.status === "blocked");
              const chosen = p.selectedBay?.itemId === i.id && p.selectedBay.bay === bay;
              const fill = blocked ? "url(#plan-blocked)" : activity ? (info ? hotColor(units, p.cuts) : "url(#plan-empty)") : info ? heat(info.pct) : "url(#plan-empty)";
              const ink = activity ? hotText(units, p.cuts) : info ? heatText(info.pct) : "#94a3b8";
              return (
                <g key={bay} opacity={dim ? 0.22 : 1}>
                  <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={fill} stroke={hit ? "#eb6834" : chosen ? "#111827" : "#64748b"} strokeWidth={hit || chosen ? 2.4 : 0.7} vectorEffect="non-scaling-stroke" />
                  {bayPx > 22 && depthPx > 9 && <text x={r.x + r.w / 2} y={r.y + r.h / 2} fontSize={fs(0.5)} textAnchor="middle" dominantBaseline="central" fill={ink} pointerEvents="none">{bay}</text>}
                </g>
              );
            })}
            <rect x={i.x} y={i.y} width={i.w} height={i.h} fill="none" stroke={outline} strokeWidth={selected || bad ? 2.4 : 1.2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
            {(horiz ? wPx : hPx) > 36 && <text x={i.x} y={i.y - 0.25} fontSize={fs(0.7)} fontWeight={700} fill="#1e293b" {...HALO} strokeWidth={3 / v.k} pointerEvents="none">{String(i.props.prefix)}</text>}
          </g>
        );
      })}
      {/* The outline of the building, always on top of the floor. */}
      <rect x={0} y={0} width={W} height={H} fill="none" stroke="#94a3b8" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
    </>
  );
});

/* ───────────────────────── The overview map ───────────────────────── */

const MiniLayers = React.memo(function MiniLayers({ items, scale }: { items: PlanItem[]; scale: number }) {
  return (
    <>
      {items.filter((i) => i.kind === "zone").map((i) => <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} fill={`${String(i.props.color ?? "#64748b")}30`} stroke={String(i.props.color ?? "#64748b")} strokeWidth={1 / scale} />)}
      {items.filter((i) => i.kind === "rack").map((i) => <rect key={i.id} x={i.x} y={i.y} width={i.w} height={Math.max(i.h, 1 / scale)} fill="#475569" />)}
      {items.filter((i) => i.kind === "wall").map((i) => <rect key={i.id} x={i.x} y={i.y} width={Math.max(i.w, 1 / scale)} height={Math.max(i.h, 1 / scale)} fill="#1e293b" />)}
    </>
  );
});

function Minimap({ W, H, items, view, size, onJump }: { W: number; H: number; items: PlanItem[]; view: View; size: { w: number; h: number }; onJump: (x: number, y: number) => void }) {
  const MAXW = 168, MAXH = 112;
  const scale = Math.min(MAXW / W, MAXH / H);
  const w = W * scale, h = H * scale;
  const vx = Math.max(0, -view.tx / view.k), vy = Math.max(0, -view.ty / view.k);
  const vw = Math.min(W - vx, size.w / view.k), vh = Math.min(H - vy, size.h / view.k);
  const jump = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onJump((e.clientX - r.left) / scale, (e.clientY - r.top) / scale);
  };
  return (
    <svg width={w} height={h} className="cursor-pointer touch-none rounded border bg-white shadow-card" aria-label={tr("Overview of the whole plan. Click to go there.")} role="img" data-testid="plan-minimap"
      onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture?.(e.pointerId); jump(e); }}
      onPointerMove={(e) => { if (e.buttons === 1) jump(e); }}>
      <g transform={`scale(${scale})`}>
        <MiniLayers items={items} scale={scale} />
        <rect x={vx} y={vy} width={Math.max(vw, 0)} height={Math.max(vh, 0)} fill="#2563eb1f" stroke="#2563eb" strokeWidth={1.5 / scale} />
      </g>
    </svg>
  );
}

/* ───────────────────────── The canvas ───────────────────────── */

export function PlanCanvas(p: Props) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 800, h: 520 });
  const [view, setView] = React.useState<View | null>(null);
  const [draft, setDraft] = React.useState<Rect | null>(null);
  const [band, setBand] = React.useState<Rect | null>(null);
  const [cursor, setCursor] = React.useState<Pt | null>(null);
  const [hover, setHover] = React.useState<{ text: string; sub?: string; x: number; y: number } | null>(null);
  const gesture = React.useRef<Gesture | null>(null);
  const pointers = React.useRef(new Map<number, { x: number; y: number }>());
  const spaceDown = React.useRef(false);
  const itemsRef = React.useRef(p.items);
  itemsRef.current = p.items;
  const W = p.settings.widthM, H = p.settings.heightM, grid = p.settings.gridM;

  const fitTo = React.useCallback((r: Rect, s: { w: number; h: number }, pad = 32) => {
    const k = Math.min(K_MAX, Math.max(K_MIN, Math.min((s.w - pad * 2) / Math.max(r.w, 1), (s.h - pad * 2) / Math.max(r.h, 1))));
    return { k, tx: (s.w - r.w * k) / 2 - r.x * k, ty: (s.h - r.h * k) / 2 - r.y * k };
  }, []);
  const fitView = React.useCallback((s = size) => setView(fitTo({ x: 0, y: 0, w: W, h: H }, s, 16)), [size, W, H, fitTo]);

  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const next = { w: Math.max(200, r.width), h: Math.max(200, r.height) };
      setSize(next);
      setView((v) => v ?? fitTo({ x: 0, y: 0, w: W, h: H }, next, 16));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H, fitTo]);
  // A different plan (another site) starts fitted.
  const fitRef = React.useRef(fitView);
  fitRef.current = fitView;
  React.useEffect(() => { fitRef.current(); }, [W, H]);

  // Fly to a rectangle on request (search results, "go to zone").
  const lastFocus = React.useRef(0);
  React.useEffect(() => {
    if (p.focus && p.focus.key !== lastFocus.current) { lastFocus.current = p.focus.key; setView(fitTo(p.focus.rect, size, 64)); }
  }, [p.focus, size, fitTo]);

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
        const k = Math.min(K_MAX, Math.max(K_MIN, cur.k * Math.exp(-e.deltaY * 0.0015)));
        const f = k / cur.k;
        return { k, tx: sx - (sx - cur.tx) * f, ty: sy - (sy - cur.ty) * f };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Holding the space bar turns any drag into a pan, as in drawing programs.
  React.useEffect(() => {
    const typing = (t: EventTarget | null) => ["INPUT", "SELECT", "TEXTAREA"].includes((t as HTMLElement)?.tagName);
    const down = (e: KeyboardEvent) => { if (e.code === "Space" && !typing(e.target)) { spaceDown.current = true; if (wrap.current?.contains(document.activeElement) || document.activeElement === document.body) e.preventDefault(); } };
    const up = (e: KeyboardEvent) => { if (e.code === "Space") spaceDown.current = false; };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const zoomBy = (f: number) => setView((cur) => {
    if (!cur) return cur;
    const k = Math.min(K_MAX, Math.max(K_MIN, cur.k * f));
    const sx = size.w / 2, sy = size.h / 2;
    return { k, tx: sx - (sx - cur.tx) * (k / cur.k), ty: sy - (sy - cur.ty) * (k / cur.k) };
  });
  const jumpTo = (x: number, y: number) => setView((cur) => (cur ? { ...cur, tx: size.w / 2 - x * cur.k, ty: size.h / 2 - y * cur.k } : cur));

  const bounds = { w: W, h: H };
  const handTool = p.tool === "hand";

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setHover(null);
    // Two fingers: pinch to zoom and drag to pan.
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const r = wrap.current!.getBoundingClientRect();
      gesture.current = { type: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: v.k, mid0: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, tx0: v.tx, ty0: v.ty };
      setDraft(null); setBand(null);
      return;
    }
    const m = toMeters(e.clientX, e.clientY);
    const panNow = e.button === 1 || spaceDown.current || handTool;
    if (panNow) { gesture.current = { type: "pan", sx: e.clientX, sy: e.clientY, tx: v.tx, ty: v.ty, moved: false }; return; }
    const handle = (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle") as Handle | null;
    const only = p.selectedIds.size === 1 ? p.items.find((i) => p.selectedIds.has(i.id)) : undefined;
    if (p.editing && handle && only) { gesture.current = { type: "resize", id: only.id, handle, start: m, from: only }; return; }
    if (p.editing && p.tool !== "select") { gesture.current = { type: "draw", start: m, rect: { x: m.x, y: m.y, w: 0, h: 0 } }; return; }
    const hit = hitTest(p.items, m.x, m.y, 3 / v.k);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (hit) {
      if (p.editing && additive) {
        const next = new Set(p.selectedIds);
        if (next.has(hit.id)) next.delete(hit.id); else next.add(hit.id);
        p.onSelect([...next]);
        return;
      }
      const group = p.editing && p.selectedIds.has(hit.id) ? new Set(p.selectedIds) : new Set([hit.id]);
      if (!p.selectedIds.has(hit.id) || !p.editing) p.onSelect([hit.id]);
      if (!p.editing && hit.kind === "rack") { const bay = bayAt(hit, m.x, m.y); if (bay) p.onBayClick(hit.id, bay); }
      if (p.editing) gesture.current = { type: "move", ids: group, start: m, from: itemsRef.current, moved: false };
      return;
    }
    if (p.editing) { gesture.current = { type: "marquee", start: m, sx: e.clientX, sy: e.clientY, add: additive, band: { x: m.x, y: m.y, w: 0, h: 0 } }; return; }
    gesture.current = { type: "pan", sx: e.clientX, sy: e.clientY, tx: v.tx, ty: v.ty, moved: false };
  };

  const describeAt = (m: Pt, sx: number, sy: number) => {
    const hit = hitTest(p.items, m.x, m.y, 2 / v.k);
    if (!hit) return setHover(null);
    const r = wrap.current!.getBoundingClientRect();
    const at = { x: sx - r.left, y: sy - r.top };
    if (hit.kind === "rack") {
      const bay = bayAt(hit, m.x, m.y);
      const code = String(hit.props.prefix);
      if (!bay) return setHover(null);
      const info = p.bays.get(bayKey(hit.id, bay));
      const units = p.activity?.get(bayKey(hit.id, bay)) ?? 0;
      const sub = !info ? "No locations yet" : p.mode === "activity" ? `${units.toLocaleString("en-US")} units picked lately` : `${Math.round(info.pct)}% full · ${info.occupied.toLocaleString("en-US")} of ${info.capacity.toLocaleString("en-US")} units`;
      return setHover({ text: `${code} · bay ${bay}`, sub: `${typeInfo(hit.props.type).label} · ${sub}`, ...at });
    }
    if (hit.kind === "zone") return setHover({ text: hit.label || `Zone ${String(hit.props.code)}`, sub: `${typeInfo(hit.props.type).label} zone`, ...at });
    if (hit.kind === "door") return setHover({ text: hit.label || "Door", ...at });
    setHover(null);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const m = toMeters(e.clientX, e.clientY);
    setCursor(m);
    const g = gesture.current;
    if (!g) { if (e.pointerType === "mouse") describeAt(m, e.clientX, e.clientY); return; }
    if (g.type === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const r = wrap.current!.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      const k = Math.min(K_MAX, Math.max(K_MIN, g.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / g.d0)));
      const f = k / g.k0;
      setView({ k, tx: mid.x - (g.mid0.x - g.tx0) * f, ty: mid.y - (g.mid0.y - g.ty0) * f });
      return;
    }
    if (g.type === "pan") {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      setView((cur) => (cur ? { ...cur, tx: g.tx + dx, ty: g.ty + dy } : cur));
    } else if (g.type === "move") {
      const dx = m.x - g.start.x, dy = m.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * v.k < 3) return;
      g.moved = true;
      p.onPreview(moveMany(g.from, g.ids, dx, dy, grid, bounds));
    } else if (g.type === "resize") {
      p.onPreview(itemsRef.current.map((i) => (i.id === g.id ? resizeItem(g.from, g.handle, m.x - g.start.x, m.y - g.start.y, grid, bounds) : i)));
    } else if (g.type === "marquee") {
      const x1 = Math.min(g.start.x, m.x), y1 = Math.min(g.start.y, m.y);
      g.band = { x: x1, y: y1, w: Math.abs(m.x - g.start.x), h: Math.abs(m.y - g.start.y) };
      setBand(g.band);
    } else if (g.type === "draw") {
      const rect = rectFrom(g.start, m, grid, bounds);
      g.rect = rect;
      setDraft(rect);
    }
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    const g = gesture.current;
    if (g?.type === "pinch") { if (pointers.current.size < 2) gesture.current = null; return; }
    gesture.current = null;
    if (!g) return;
    if (g.type === "pan") { if (!g.moved) p.onSelect([]); return; }
    if (g.type === "move") { if (g.moved) p.onCommit(itemsRef.current); return; }
    if (g.type === "resize") { p.onCommit(itemsRef.current); return; }
    if (g.type === "marquee") {
      setBand(null);
      const tooSmall = (g.band.w + g.band.h) * v.k < 4;
      if (tooSmall) { if (!g.add) p.onSelect([]); return; }
      const caught = inBand(itemsRef.current, g.band).map((i) => i.id);
      p.onSelect(g.add ? [...new Set([...p.selectedIds, ...caught])] : caught);
      return;
    }
    // Drawing a new shape.
    setDraft(null);
    const r = g.rect;
    const m = toMeters(e.clientX, e.clientY);
    const sn = (n: number) => (grid > 0 ? Math.round(n / grid) * grid : n);
    let rect = r;
    if (p.tool === "label") rect = { x: Math.min(m.x, W - 6), y: Math.min(m.y, H - 1.5), w: 6, h: 1.5 };
    else if (p.tool === "wall") rect = r.w >= r.h ? { ...r, h: 0.3, w: Math.max(r.w, 0.3) } : { ...r, w: 0.3, h: Math.max(r.h, 0.3) };
    else if (p.tool === "door") {
      if (r.w < 1 && r.h < 1) rect = { x: Math.max(0, Math.min(sn(g.start.x), W - 3.6)), y: Math.max(0, Math.min(sn(g.start.y), H - 0.5)), w: 3.6, h: 0.5 };
      else rect = r.w >= r.h ? { ...r, h: 0.5, w: Math.max(r.w, 1.2) } : { ...r, w: 0.5, h: Math.max(r.h, 1.2) };
    } else if (p.tool === "column") {
      if (r.w < 0.3 && r.h < 0.3) rect = { x: Math.max(0, Math.min(sn(g.start.x), W - 0.6)), y: Math.max(0, Math.min(sn(g.start.y), H - 0.6)), w: 0.6, h: 0.6 };
    } else if (r.w < 1 || r.h < 0.5) { p.onToolDone(); return; }
    if (p.tool === "rack") { const info = typeInfo(p.rackType); if (Math.max(rect.w, rect.h) < info.bayW * 0.9) { p.onToolDone(); return; } }
    const item = newItem(p.tool as PlanItem["kind"], rect, itemsRef.current, p.rackType);
    p.onCommit([...itemsRef.current, item], [item.id]);
    p.onToolDone();
  };

  const selected = React.useMemo(() => p.items.filter((i) => p.selectedIds.has(i.id)), [p.items, p.selectedIds]);
  const only = selected.length === 1 ? selected[0] : null;
  const group = selected.length > 1 ? bbox(selected) : null;
  const showGrid = p.editing && grid * v.k >= 7;
  const showMajor = !p.editing && v.k >= 1.2;
  const toolCursor = spaceDown.current || handTool ? "grab" : p.editing && p.tool !== "select" ? "crosshair" : "default";
  const big = W * H > 6000 || p.items.length > 40;

  return (
    <div ref={wrap} className={`relative ${p.tall ? "h-[calc(100vh-250px)]" : "h-[min(72vh,760px)]"} min-h-[380px] overflow-hidden rounded-lg border bg-[#e8ebf0] shadow-inner`} style={{ cursor: toolCursor }} data-testid="plan-canvas">
      <svg className="size-full touch-none select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={() => { setCursor(null); setHover(null); }} role="img" aria-label={tr("Warehouse floor plan")}>
        <defs>
          <pattern id="plan-grid" width={grid} height={grid} patternUnits="userSpaceOnUse"><path d={`M ${grid} 0 L 0 0 0 ${grid}`} fill="none" stroke="#e2e8f0" strokeWidth={1} vectorEffect="non-scaling-stroke" /></pattern>
          <pattern id="plan-major" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M 10 0 L 0 0 0 10" fill="none" stroke="#eef1f6" strokeWidth={1} vectorEffect="non-scaling-stroke" /></pattern>
          <pattern id="plan-empty" width="0.5" height="0.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.5" height="0.5" fill="#fff" /><line x1="0" y1="0" x2="0" y2="0.5" stroke="#e5e7eb" strokeWidth="0.12" /></pattern>
          <pattern id="plan-blocked" width="0.4" height="0.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.4" height="0.4" fill="#fee2e2" /><line x1="0" y1="0" x2="0" y2="0.4" stroke="#ef4444" strokeWidth="0.12" /></pattern>
        </defs>
        <g transform={`translate(${v.tx} ${v.ty}) scale(${v.k})`}>
          <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
          {p.background && <image href={p.background.url} x={p.background.x} y={p.background.y} width={p.background.w} height={p.background.h} opacity={p.background.opacity} preserveAspectRatio="none" pointerEvents="none" />}
          {showMajor && <rect x={0} y={0} width={W} height={H} fill="url(#plan-major)" pointerEvents="none" />}
          {showGrid && <rect x={0} y={0} width={W} height={H} fill="url(#plan-grid)" pointerEvents="none" />}

          <Layers W={W} H={H} items={p.items} view={v} size={size} selectedIds={p.selectedIds} selectedBay={p.selectedBay} bays={p.bays} racks={p.racks} mode={p.mode} activity={p.activity} cuts={p.cuts} highlight={p.highlight} problemIds={p.problemIds} />

          {draft && <rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} fill="#2563eb22" stroke="#2563eb" strokeDasharray="5 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {band && <rect x={band.x} y={band.y} width={band.w} height={band.h} fill="#2563eb14" stroke="#2563eb" strokeDasharray="4 3" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {group && <rect x={group.x} y={group.y} width={group.w} height={group.h} fill="none" stroke="#2563eb" strokeDasharray="6 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />}

          {p.editing && only && only.kind !== "label" && HANDLES.map((h) => {
            const s = 9 / v.k;
            const [fx, fy] = HANDLE_POS[h];
            return <rect key={h} data-handle={h} x={only.x + only.w * fx - s / 2} y={only.y + only.h * fy - s / 2} width={s} height={s} fill="#fff" stroke="#2563eb" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ cursor: CURSOR[h] }} />;
          })}
        </g>
      </svg>

      {hover && !gesture.current && (
        <div className="pointer-events-none absolute z-10 max-w-[260px] rounded-md border bg-foreground px-2.5 py-1.5 text-xs text-white shadow-pop" style={{ left: Math.min(hover.x + 14, size.w - 270), top: Math.min(hover.y + 14, size.h - 56) }} role="tooltip">
          <div className="font-semibold">{tx(hover.text)}</div>
          {hover.sub && <div className="text-white/75">{tx(hover.sub)}</div>}
        </div>
      )}

      {big && size.w >= 520 && <div className="absolute bottom-2 left-2"><Minimap W={W} H={H} items={p.items} view={v} size={size} onJump={jumpTo} /></div>}
      <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md border bg-surface p-0.5 shadow-card">
        <Hint label={tr("Zoom out")}><button className="rounded p-1.5 hover:bg-accent" onClick={() => zoomBy(1 / 1.3)} aria-label={tr("Zoom out")}><Minus className="size-3.5" /></button></Hint>
        <Hint label={tr("Zoom in")}><button className="rounded p-1.5 hover:bg-accent" onClick={() => zoomBy(1.3)} aria-label={tr("Zoom in")}><Plus className="size-3.5" /></button></Hint>
        <Hint label={tr("Fit the whole plan")}><button className="rounded p-1.5 hover:bg-accent" onClick={() => fitView()} aria-label={tr("Fit plan to screen")}><Maximize2 className="size-3.5" /></button></Hint>
      </div>
      <div className="pointer-events-none absolute right-2 top-2 rounded bg-surface/90 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground shadow-card">
        {cursor && cursor.x >= 0 && cursor.x <= W && cursor.y >= 0 && cursor.y <= H ? `${cursor.x.toFixed(1)} m, ${cursor.y.toFixed(1)} m · ` : ""}{W} × {H} m · {Math.round(v.k * 100) / 100} {tr("px/m")}
      </div>
      <ScaleBar k={v.k} />
    </div>
  );
}

/** A ruler of round length (1, 2, 5, 10, 20 … metres) that is roughly 100 pixels long at the current zoom. */
function ScaleBar({ k }: { k: number }) {
  const target = 110 / k;
  const pow = 10 ** Math.floor(Math.log10(target));
  const m = [1, 2, 5, 10].map((n) => n * pow).find((n) => n >= target * 0.7) ?? pow * 10;
  return (
    <div className="pointer-events-none absolute right-2 top-8 flex flex-col items-end gap-0.5 text-[10px] text-muted-foreground" aria-hidden>
      <div className="h-1.5 border-x border-b border-slate-500" style={{ width: m * k }} />
      <span className="rounded bg-surface/90 px-1 font-mono">{m >= 1000 ? tr("{v0} km", { v0: m / 1000 }) : `${m} m`}</span>
    </div>
  );
}
