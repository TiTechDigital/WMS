"use client";

import * as React from "react";
import { Copy, Layers, RotateCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress, utilizationTone } from "@/components/ui/progress";
import { STORAGE_TYPES, rackBays, rackLevels, typeInfo, type BayInfo, type PlanItem, type PlanSettings, type Problem } from "@/lib/domain/floor-plan";
import { formatNumber } from "@/lib/format";
import type { InventoryRecord, Location } from "@/types";

const sel = "h-8 w-full rounded-md border border-input bg-surface px-2 text-[13px] shadow-card focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15";

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-2xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-2xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** A number that can be typed freely and is applied when you leave the field or press Enter. */
export function NumField({ value, onCommit, step = 0.1, min, max, label }: { value: number; onCommit: (n: number) => void; step?: number; min?: number; max?: number; label: string }) {
  const [text, setText] = React.useState(String(value));
  React.useEffect(() => setText(String(value)), [value]);
  const apply = () => {
    const n = Number(text.replace(",", "."));
    if (!Number.isFinite(n) || text.trim() === "") return setText(String(value));
    const c = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    setText(String(c));
    if (c !== value) onCommit(c);
  };
  return <Input aria-label={label} inputMode="decimal" step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === "Enter" && apply()} className="h-8 text-[13px] tabular" />;
}

interface EditProps {
  item: PlanItem;
  saved: boolean;
  busy: boolean;
  onChange: (next: PlanItem) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onRotate: () => void;
  onGenerate: () => void;
  onRepeat?: () => void;
}

export function ItemEditor({ item, saved, busy, onChange, onDelete, onDuplicate, onRotate, onGenerate, onRepeat }: EditProps) {
  const set = (patch: Partial<PlanItem>) => onChange({ ...item, ...patch });
  const prop = (patch: Record<string, unknown>) => onChange({ ...item, props: { ...item.props, ...patch } });
  const title = { rack: "Rack", zone: "Zone", wall: "Wall", label: "Label", door: "Door", column: "Column" }[item.kind];
  const info = typeInfo(item.props.type);
  const bays = rackBays(item), levels = rackLevels(item);
  return (
    <div className="space-y-3" data-testid="item-editor">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="flex items-center gap-0.5">
          {item.kind !== "label" && <Button variant="ghost" size="icon-sm" aria-label="Rotate a quarter turn" onClick={onRotate}><RotateCw /></Button>}
          <Button variant="ghost" size="icon-sm" aria-label="Duplicate" onClick={onDuplicate}><Copy /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Delete" onClick={onDelete}><Trash2 /></Button>
        </div>
      </div>

      {item.kind !== "wall" && item.kind !== "column" && <Row label={item.kind === "label" ? "Text" : "Name"}><Input aria-label="Name" value={item.label} maxLength={60} onChange={(e) => set({ label: e.target.value, ...(item.kind === "label" ? { w: Math.max(1, Math.round(e.target.value.length * (Number(item.props.size) || 1.2) * 0.6 * 10) / 10) } : {}) })} className="h-8 text-[13px]" /></Row>}

      {item.kind === "rack" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Code" hint="Starts every location name"><Input aria-label="Code" value={String(item.props.prefix ?? "")} maxLength={8} onChange={(e) => prop({ prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} className="h-8 font-mono text-[13px]" /></Row>
            <Row label="Type"><select aria-label="Type" className={sel} value={String(item.props.type)} onChange={(e) => prop({ type: e.target.value, capacity: typeInfo(e.target.value).capacity })}>{STORAGE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Row>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Row label="Bays"><NumField label="Bays" value={bays} min={1} max={80} step={1} onCommit={(n) => prop({ bays: Math.round(n) })} /></Row>
            <Row label="Levels"><NumField label="Levels" value={levels} min={1} max={12} step={1} onCommit={(n) => prop({ levels: Math.round(n) })} /></Row>
            <Row label="Units / loc."><NumField label="Capacity per location" value={Number(item.props.capacity) || 0} min={0} step={1} onCommit={(n) => prop({ capacity: Math.round(n) })} /></Row>
          </div>
          <Button variant="outline" size="sm" className="w-full" onClick={() => prop({ bays: Math.max(1, Math.round(Math.max(item.w, item.h) / info.bayW)) })}>Fit bays to length ({info.bayW} m each)</Button>
          {onRepeat && <Button variant="outline" size="sm" className="w-full" onClick={onRepeat}>Repeat as rows…</Button>}
          <div className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground">
            <p>{bays} bays × {levels} level{levels === 1 ? "" : "s"} = <span className="font-semibold text-foreground">{bays * levels}</span> locations, named <span className="font-mono">{String(item.props.prefix)}-01-01</span> to <span className="font-mono">{String(item.props.prefix)}-{String(bays).padStart(2, "0")}-{String(levels).padStart(2, "0")}</span>.</p>
            <Button size="sm" className="mt-2 w-full" disabled={!saved || busy} onClick={onGenerate}><Layers /> Create the locations</Button>
            {!saved && <p className="mt-1.5">Save the plan first, then create the locations.</p>}
            {saved && <p className="mt-1.5">Only missing locations are created; existing ones are left alone. Save any changes to this rack first.</p>}
          </div>
        </>
      )}

      {item.kind === "zone" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Code"><Input aria-label="Code" value={String(item.props.code ?? "")} maxLength={6} onChange={(e) => prop({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} className="h-8 font-mono text-[13px]" /></Row>
            <Row label="Type"><select aria-label="Type" className={sel} value={String(item.props.type)} onChange={(e) => prop({ type: e.target.value, color: typeInfo(e.target.value).color })}>{STORAGE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Row>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Temperature"><Input aria-label="Temperature" placeholder="e.g. 2–6 °C" value={String(item.props.temperature ?? "")} maxLength={20} onChange={(e) => prop({ temperature: e.target.value || undefined })} className="h-8 text-[13px]" /></Row>
            <Row label="Colour"><input aria-label="Colour" type="color" value={String(item.props.color ?? "#64748b")} onChange={(e) => prop({ color: e.target.value })} className="h-8 w-full cursor-pointer rounded-md border border-input bg-surface p-0.5" /></Row>
          </div>
        </>
      )}

      {item.kind === "door" && (
        <Row label="Kind"><select aria-label="Door kind" className={sel} value={String(item.props.type ?? "dock")} onChange={(e) => prop({ type: e.target.value })}><option value="dock">Dock door (trucks)</option><option value="gate">Gate / personnel door</option><option value="exit">Emergency exit</option></select></Row>
      )}

      {item.kind === "label" && <Row label="Text size (m)"><NumField label="Text size" value={Number(item.props.size) || 1.2} min={0.5} max={20} onCommit={(n) => prop({ size: n })} /></Row>}

      <div className="grid grid-cols-4 gap-2">
        <Row label="X (m)"><NumField label="X" value={item.x} min={0} onCommit={(n) => set({ x: n })} /></Row>
        <Row label="Y (m)"><NumField label="Y" value={item.y} min={0} onCommit={(n) => set({ y: n })} /></Row>
        {item.kind !== "label" && <><Row label="Width"><NumField label="Width" value={item.w} min={0.3} onCommit={(n) => set({ w: n })} /></Row><Row label="Depth"><NumField label="Depth" value={item.h} min={0.3} onCommit={(n) => set({ h: n })} /></Row></>}
      </div>
    </div>
  );
}

export function PlanSettingsEditor({ settings, onChange, problems, unplacedCount, unplaced, children }: { settings: PlanSettings; onChange: (s: Partial<PlanSettings>) => void; problems: Problem[]; unplacedCount: number; unplaced: string[]; children?: React.ReactNode }) {
  return (
    <div className="space-y-3" data-testid="plan-settings">
      <h3 className="text-sm font-semibold">The plan</h3>
      <div className="grid grid-cols-3 gap-2">
        <Row label="Width (m)"><NumField label="Plan width" value={settings.widthM} min={5} max={1000} step={1} onCommit={(n) => onChange({ widthM: n })} /></Row>
        <Row label="Length (m)"><NumField label="Plan length" value={settings.heightM} min={5} max={1000} step={1} onCommit={(n) => onChange({ heightM: n })} /></Row>
        <Row label="Snap (m)"><select aria-label="Snap to" className={sel} value={settings.gridM} onChange={(e) => onChange({ gridM: Number(e.target.value) })}>{[0.1, 0.25, 0.5, 1].map((g) => <option key={g} value={g}>{g}</option>)}</select></Row>
      </div>
      <p className="text-xs text-muted-foreground">Pick a tool above and drag on the plan to draw. Click a shape to move it, drag its handles to resize it. Drag on empty space to select an area, hold Space (or use the hand) to move around, scroll to zoom.</p>
      {problems.length > 0 && (
        <ul className="space-y-1 text-xs" aria-label="Problems with the plan">
          {problems.map((p, i) => <li key={i} className={p.blocking ? "text-destructive" : "text-warning-text"}>{p.blocking ? "Fix: " : "Check: "}{p.message}</li>)}
        </ul>
      )}
      {unplacedCount > 0 && (
        <div className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground">
          <p><span className="font-semibold text-foreground">{formatNumber(unplacedCount)}</span> location{unplacedCount === 1 ? " is" : "s are"} not on the plan yet.</p>
          <p className="mt-1 font-mono">{unplaced.slice(0, 6).join(", ")}{unplacedCount > 6 ? "…" : ""}</p>
          <p className="mt-1">Draw a rack whose code matches their names (for example a rack coded A01 adopts A01-01-01) and press “Create the locations”: existing ones are placed, not duplicated.</p>
        </div>
      )}
      {children}
    </div>
  );
}

export function BayInspector({ rack, bay, info, inventory, onOpen }: { rack: PlanItem; bay: number; info: BayInfo | undefined; inventory: InventoryRecord[]; onOpen: (l: Location | string) => void }) {
  const byCode = React.useMemo(() => { const m = new Map<string, InventoryRecord[]>(); inventory.forEach((r) => m.set(r.locationCode, [...(m.get(r.locationCode) ?? []), r])); return m; }, [inventory]);
  return (
    <div className="space-y-3" data-testid="bay-inspector">
      <div>
        <h3 className="text-sm font-semibold">{String(rack.props.prefix)} · bay {bay}</h3>
        <p className="text-xs text-muted-foreground">{rack.label} · {typeInfo(rack.props.type).label}</p>
      </div>
      {!info ? <p className="text-xs text-muted-foreground">No locations in this bay yet.</p> : (
        <>
          <div className="flex items-center gap-2">
            <Progress value={info.pct} tone={utilizationTone(info.pct)} className="flex-1" />
            <span className="w-10 text-right text-xs tabular">{info.pct.toFixed(0)}%</span>
          </div>
          <p className="text-xs text-muted-foreground">{formatNumber(info.occupied)} of {formatNumber(info.capacity)} units</p>
          <div className="space-y-1.5" aria-label="Levels, top to bottom">
            {info.locations.map(({ level, location }) => {
              const stock = byCode.get(location.code) ?? [];
              const pct = location.capacity ? (location.occupied / location.capacity) * 100 : 0;
              return (
                <button key={location.id} onClick={() => onOpen(location.code)} className="block w-full rounded-md border bg-surface p-2 text-left hover:bg-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium">{location.code}</span>
                    <span className="text-2xs text-muted-foreground">Level {level}{location.status !== "active" ? ` · ${location.status}` : ""}</span>
                  </div>
                  <Progress value={pct} tone={utilizationTone(pct)} className="mt-1.5" />
                  <div className="mt-1 text-2xs text-muted-foreground">
                    {stock.length ? stock.slice(0, 3).map((s) => `${s.sku} × ${formatNumber(s.total)}`).join(" · ") + (stock.length > 3 ? ` · +${stock.length - 3}` : "") : "Empty"}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
      <p className="text-2xs text-muted-foreground">Levels are shown top to bottom, as you would see the rack from the aisle.</p>
    </div>
  );
}
