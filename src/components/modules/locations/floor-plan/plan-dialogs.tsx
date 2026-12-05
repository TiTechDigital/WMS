"use client";

import * as React from "react";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Copy, Image as ImageIcon, Layers, Rows3, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MAX_REPEAT, SIZE_PRESETS, TEMPLATES, repeatRack, startPlan, type AlignMode, type Background, type PlanItem, type RepeatOptions, type TemplateId } from "@/lib/domain/floor-plan";
import { NumField } from "./plan-inspector";

const sel = "h-8 w-full rounded-md border border-input bg-surface px-2 text-[13px] shadow-card focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-2xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-2xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/* ───────── Repeat a rack into rows ───────── */

export function RepeatDialog({ open, onOpenChange, source, items, bounds, onApply }: {
  open: boolean; onOpenChange: (o: boolean) => void; source: PlanItem | null; items: PlanItem[]; bounds: { w: number; h: number }; onApply: (created: PlanItem[]) => void;
}) {
  const [o, setO] = React.useState<RepeatOptions>({ cols: 1, rows: 6, gapX: 0, aisle: 3, backToBack: true });
  const set = (p: Partial<RepeatOptions>) => setO((cur) => ({ ...cur, ...p }));
  const result = React.useMemo(() => (source && open ? repeatRack(source, items, o, bounds) : { created: [], skipped: 0 }), [source, items, o, bounds, open]);
  if (!source) return null;
  const slots = result.created.length * (Number(source.props.bays) || 1) * (Number(source.props.levels) || 1);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Repeat rack {String(source.props.prefix)}</DialogTitle>
          <DialogDescription>Make many copies in rows, like real aisles. New racks get the next codes in the series.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rows (down the plan)"><NumField label="Rows" value={o.rows} min={1} max={MAX_REPEAT} step={1} onCommit={(n) => set({ rows: Math.round(n) })} /></Field>
            <Field label="Racks along each row"><NumField label="Racks per row" value={o.cols} min={1} max={MAX_REPEAT} step={1} onCommit={(n) => set({ cols: Math.round(n) })} /></Field>
            <Field label="Aisle between rows (m)" hint="Space for a forklift, usually 3 to 4 m"><NumField label="Aisle" value={o.aisle} min={0} max={20} onCommit={(n) => set({ aisle: n })} /></Field>
            <Field label="Gap along the row (m)"><NumField label="Gap along the row" value={o.gapX} min={0} max={50} onCommit={(n) => set({ gapX: n })} /></Field>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={o.backToBack} onChange={(e) => set({ backToBack: e.target.checked })} />
            <span>Back to back<span className="block text-2xs text-muted-foreground">Rows come in pairs that touch, with the aisle between pairs. This is how most warehouses are laid out and saves floor space.</span></span>
          </label>
          <div className="rounded-md border bg-subtle p-2.5 text-xs" data-testid="repeat-preview">
            <p><span className="font-semibold">{result.created.length.toLocaleString("en-US")}</span> new rack{result.created.length === 1 ? "" : "s"}, about <span className="font-semibold">{slots.toLocaleString("en-US")}</span> more locations once you create them.</p>
            {result.skipped > 0 && <p className="mt-1 text-warning-text">{result.skipped} would fall outside the plan and are left out. Make the plan bigger, or use fewer rows.</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!result.created.length} onClick={() => { onApply(result.created); onOpenChange(false); }}><Rows3 /> Add {result.created.length.toLocaleString("en-US")} racks</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ───────── Start a new plan from a template ───────── */

export function TemplatePicker({ onStart, hasPlan }: { onStart: (items: PlanItem[], w: number, h: number) => void; hasPlan: boolean }) {
  const [template, setTemplate] = React.useState<TemplateId>("distribution");
  const [size, setSize] = React.useState(1);
  const [custom, setCustom] = React.useState({ w: 100, h: 60 });
  const isCustom = size === -1;
  const w = isCustom ? custom.w : SIZE_PRESETS[size].w, h = isCustom ? custom.h : SIZE_PRESETS[size].h;
  return (
    <div className="space-y-3 rounded-md border border-dashed bg-subtle p-4" data-testid="template-picker">
      <div>
        <p className="text-sm font-semibold">{hasPlan ? "Start over from a template" : "Start your floor plan"}</p>
        <p className="text-xs text-muted-foreground">Pick the size of the building and a starting layout. You can move, resize and delete everything afterwards.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {TEMPLATES.map((t) => (
          <button key={t.id} type="button" aria-pressed={template === t.id} onClick={() => setTemplate(t.id)} className={`rounded-md border p-2.5 text-left text-xs transition-colors ${template === t.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-surface hover:bg-accent"}`}>
            <span className="block text-sm font-semibold">{t.label}</span>
            <span className="text-muted-foreground">{t.description}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Field label="Size of the building">
          <select aria-label="Size of the building" className={sel} value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {SIZE_PRESETS.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}
            <option value={-1}>Custom size…</option>
          </select>
        </Field>
        {isCustom && <><Field label="Width (m)"><NumField label="Building width" value={custom.w} min={10} max={1000} step={1} onCommit={(n) => setCustom((c) => ({ ...c, w: n }))} /></Field><Field label="Length (m)"><NumField label="Building length" value={custom.h} min={10} max={1000} step={1} onCommit={(n) => setCustom((c) => ({ ...c, h: n }))} /></Field></>}
      </div>
      <Button size="sm" onClick={() => onStart(startPlan(template, w, h), w, h)}>Create the plan ({w} × {h} m)</Button>
    </div>
  );
}

/* ───────── Several shapes selected ───────── */

const ALIGN: { mode: AlignMode; label: string; icon: React.ReactNode }[] = [
  { mode: "left", label: "Align left", icon: <AlignStartVertical /> },
  { mode: "center", label: "Align centres", icon: <AlignCenterVertical /> },
  { mode: "right", label: "Align right", icon: <AlignEndVertical /> },
  { mode: "top", label: "Align top", icon: <AlignStartHorizontal /> },
  { mode: "middle", label: "Align middles", icon: <AlignCenterHorizontal /> },
  { mode: "bottom", label: "Align bottom", icon: <AlignEndHorizontal /> },
];

export function MultiEditor({ items, saved, busy, onAlign, onDistribute, onDuplicate, onDelete, onRepeat, onGenerate }: {
  items: PlanItem[]; saved: boolean; busy: boolean;
  onAlign: (m: AlignMode) => void; onDistribute: (axis: "x" | "y") => void; onDuplicate: () => void; onDelete: () => void; onRepeat: (() => void) | null; onGenerate: () => void;
}) {
  const racks = items.filter((i) => i.kind === "rack");
  const slots = racks.reduce((n, i) => n + (Number(i.props.bays) || 1) * (Number(i.props.levels) || 1), 0);
  return (
    <div className="space-y-3" data-testid="multi-editor">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{items.length} shapes selected</h3>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" aria-label="Duplicate selection" onClick={onDuplicate}><Copy /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Delete selection" onClick={onDelete}><Trash2 /></Button>
        </div>
      </div>
      <div>
        <p className="mb-1 text-2xs font-medium text-muted-foreground">Align</p>
        <div className="flex flex-wrap gap-1">
          {ALIGN.map((a) => <Button key={a.mode} variant="outline" size="icon-sm" aria-label={a.label} title={a.label} onClick={() => onAlign(a.mode)}>{a.icon}</Button>)}
        </div>
      </div>
      <div>
        <p className="mb-1 text-2xs font-medium text-muted-foreground">Spread evenly</p>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" disabled={items.length < 3} onClick={() => onDistribute("x")}>Across</Button>
          <Button variant="outline" size="sm" disabled={items.length < 3} onClick={() => onDistribute("y")}>Down</Button>
        </div>
      </div>
      {onRepeat && <Button variant="outline" size="sm" className="w-full" onClick={onRepeat}><Rows3 /> Repeat as rows…</Button>}
      {racks.length > 0 && (
        <div className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground">
          <p><span className="font-semibold text-foreground">{racks.length.toLocaleString("en-US")}</span> rack{racks.length === 1 ? "" : "s"} selected, <span className="font-semibold text-foreground">{slots.toLocaleString("en-US")}</span> locations.</p>
          <Button size="sm" className="mt-2 w-full" disabled={!saved || busy} onClick={onGenerate}><Layers /> Create locations for all</Button>
          <p className="mt-1.5">{saved ? "Only missing locations are created." : "Save the plan first, then create the locations."}</p>
        </div>
      )}
      <p className="text-2xs text-muted-foreground">Drag any selected shape to move them all. Shift-click adds or removes a shape. Drag on empty space to select an area.</p>
    </div>
  );
}

/* ───────── Background picture ───────── */

const MAX_BYTES = 5 * 1024 * 1024;

export function BackgroundEditor({ background, planW, planH, canUpload, busy, onUpload, onRemove, onChange }: {
  background: (Background & { url: string }) | null; planW: number; planH: number; canUpload: boolean; busy: boolean;
  onUpload: (file: File) => void; onRemove: () => void; onChange: (b: Partial<Pick<Background, "x" | "y" | "w" | "h" | "opacity">>) => void;
}) {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2 border-t pt-3" data-testid="background-editor">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold">Background picture</h4>
        {!background && <Button variant="outline" size="sm" disabled={!canUpload || busy} onClick={() => input.current?.click()}><Upload /> Add</Button>}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Background picture file" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ""; }} />
      {!background ? (
        <p className="text-2xs text-muted-foreground">{canUpload ? "Put the architect's drawing of the building under your plan and trace over it. PNG, JPEG or WebP, up to 5 MB." : "Save the plan once, then you can add a picture of the building to draw over."}</p>
      ) : (
        <>
          <div className="flex items-center gap-2 text-2xs text-muted-foreground"><ImageIcon className="size-3.5" /> A picture is under the plan. It is not part of the stock data.</div>
          <label className="block space-y-1">
            <span className="text-2xs font-medium text-muted-foreground">See-through ({Math.round(background.opacity * 100)}%)</span>
            <input aria-label="Picture opacity" type="range" min={5} max={100} value={Math.round(background.opacity * 100)} onChange={(e) => onChange({ opacity: Number(e.target.value) / 100 })} className="w-full" />
          </label>
          <div className="grid grid-cols-4 gap-2">
            <Field label="X (m)"><NumField label="Picture X" value={background.x} onCommit={(n) => onChange({ x: n })} /></Field>
            <Field label="Y (m)"><NumField label="Picture Y" value={background.y} onCommit={(n) => onChange({ y: n })} /></Field>
            <Field label="Width"><NumField label="Picture width" value={background.w} min={1} max={5000} onCommit={(n) => onChange({ w: n, h: Math.round((n * background.h / background.w) * 100) / 100 })} /></Field>
            <Field label="Height"><NumField label="Picture height" value={background.h} min={1} max={5000} onCommit={(n) => onChange({ h: n, w: Math.round((n * background.w / background.h) * 100) / 100 })} /></Field>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" onClick={() => { const h = Math.round((planW * background.h / background.w) * 100) / 100; onChange({ x: 0, y: 0, w: planW, h }); }}>Fit to width</Button>
            <Button variant="outline" size="sm" onClick={() => onChange({ x: 0, y: 0, w: planW, h: planH })}>Stretch to plan</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={onRemove}><Trash2 /> Remove</Button>
          </div>
          <p className="text-2xs text-muted-foreground">Size it so a known wall matches its real length in metres.</p>
        </>
      )}
    </div>
  );
}

export const BG_MAX_BYTES = MAX_BYTES;
