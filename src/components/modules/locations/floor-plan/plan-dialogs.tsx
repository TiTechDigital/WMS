"use client";

import * as React from "react";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Copy, Image as ImageIcon, Layers, Rows3, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MAX_REPEAT, SIZE_PRESETS, TEMPLATES, repeatRack, startPlan, type AlignMode, type Background, type PlanItem, type RepeatOptions, type TemplateId } from "@/lib/domain/floor-plan";
import { NumField } from "./plan-inspector";
import { t as tr, tx } from "@/lib/i18n";

const sel = "h-8 w-full rounded-md border border-input bg-surface px-2 text-[13px] shadow-card focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-2xs font-medium text-muted-foreground">{tx(label)}</span>
      {children}
      {hint && <span className="block text-2xs text-muted-foreground">{tx(hint)}</span>}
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
          <DialogTitle>{tr("Repeat rack")} {String(source.props.prefix)}</DialogTitle>
          <DialogDescription>{tr("Make many copies in rows, like real aisles. New racks get the next codes in the series.")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr("Rows (down the plan)")}><NumField label={tr("Rows")} value={o.rows} min={1} max={MAX_REPEAT} step={1} onCommit={(n) => set({ rows: Math.round(n) })} /></Field>
            <Field label={tr("Racks along each row")}><NumField label={tr("Racks per row")} value={o.cols} min={1} max={MAX_REPEAT} step={1} onCommit={(n) => set({ cols: Math.round(n) })} /></Field>
            <Field label={tr("Aisle between rows (m)")} hint={tr("Space for a forklift, usually 3 to 4 m")}><NumField label={tr("Aisle")} value={o.aisle} min={0} max={20} onCommit={(n) => set({ aisle: n })} /></Field>
            <Field label={tr("Gap along the row (m)")}><NumField label={tr("Gap along the row")} value={o.gapX} min={0} max={50} onCommit={(n) => set({ gapX: n })} /></Field>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={o.backToBack} onChange={(e) => set({ backToBack: e.target.checked })} />
            <span>{tr("Back to back")}<span className="block text-2xs text-muted-foreground">{tr("Rows come in pairs that touch, with the aisle between pairs. This is how most warehouses are laid out and saves floor space.")}</span></span>
          </label>
          <div className="rounded-md border bg-subtle p-2.5 text-xs" data-testid="repeat-preview">
            <p><span className="font-semibold">{result.created.length.toLocaleString("en-US")}</span> {tr("new rack")}{result.created.length === 1 ? "" : "s"}{tr(", about")} <span className="font-semibold">{slots.toLocaleString("en-US")}</span> {tr("more locations once you create them.")}</p>
            {result.skipped > 0 && <p className="mt-1 text-warning-text">{result.skipped} {tr("would fall outside the plan and are left out. Make the plan bigger, or use fewer rows.")}</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("Cancel")}</Button>
          <Button disabled={!result.created.length} onClick={() => { onApply(result.created); onOpenChange(false); }}><Rows3 /> {tr("Add")} {result.created.length.toLocaleString("en-US")} {tr("racks")}</Button>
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
        <p className="text-sm font-semibold">{hasPlan ? tr("Start over from a template") : tr("Start your floor plan")}</p>
        <p className="text-xs text-muted-foreground">{tr("Pick the size of the building and a starting layout. You can move, resize and delete everything afterwards.")}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {TEMPLATES.map((t) => (
          <button key={t.id} type="button" aria-pressed={template === t.id} onClick={() => setTemplate(t.id)} className={`rounded-md border p-2.5 text-left text-xs transition-colors ${template === t.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-surface hover:bg-accent"}`}>
            <span className="block text-sm font-semibold">{tx(t.label)}</span>
            <span className="text-muted-foreground">{tx(t.description)}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_auto_auto]">
        <Field label={tr("Size of the building")}>
          <select aria-label={tr("Size of the building")} className={sel} value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {SIZE_PRESETS.map((s, i) => <option key={s.label} value={i}>{tx(s.label)}</option>)}
            <option value={-1}>{tr("Custom size…")}</option>
          </select>
        </Field>
        {isCustom && <><Field label={tr("Width (m)")}><NumField label={tr("Building width")} value={custom.w} min={10} max={1000} step={1} onCommit={(n) => setCustom((c) => ({ ...c, w: n }))} /></Field><Field label={tr("Length (m)")}><NumField label={tr("Building length")} value={custom.h} min={10} max={1000} step={1} onCommit={(n) => setCustom((c) => ({ ...c, h: n }))} /></Field></>}
      </div>
      <Button size="sm" onClick={() => onStart(startPlan(template, w, h), w, h)}>{tr("Create the plan (")}{w} × {h} m)</Button>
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
        <h3 className="text-sm font-semibold">{items.length} {tr("shapes selected")}</h3>
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" aria-label={tr("Duplicate selection")} onClick={onDuplicate}><Copy /></Button>
          <Button variant="ghost" size="icon-sm" aria-label={tr("Delete selection")} onClick={onDelete}><Trash2 /></Button>
        </div>
      </div>
      <div>
        <p className="mb-1 text-2xs font-medium text-muted-foreground">{tr("Align")}</p>
        <div className="flex flex-wrap gap-1">
          {ALIGN.map((a) => <Button key={a.mode} variant="outline" size="icon-sm" aria-label={a.label} title={a.label} onClick={() => onAlign(a.mode)}>{a.icon}</Button>)}
        </div>
      </div>
      <div>
        <p className="mb-1 text-2xs font-medium text-muted-foreground">{tr("Spread evenly")}</p>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" disabled={items.length < 3} onClick={() => onDistribute("x")}>{tr("Across")}</Button>
          <Button variant="outline" size="sm" disabled={items.length < 3} onClick={() => onDistribute("y")}>{tr("Down")}</Button>
        </div>
      </div>
      {onRepeat && <Button variant="outline" size="sm" className="w-full" onClick={onRepeat}><Rows3 /> {tr("Repeat as rows…")}</Button>}
      {racks.length > 0 && (
        <div className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground">
          <p><span className="font-semibold text-foreground">{racks.length.toLocaleString("en-US")}</span> {tr("rack")}{racks.length === 1 ? "" : "s"} {tr("selected,")} <span className="font-semibold text-foreground">{slots.toLocaleString("en-US")}</span> {tr("locations.")}</p>
          <Button size="sm" className="mt-2 w-full" disabled={!saved || busy} onClick={onGenerate}><Layers /> {tr("Create locations for all")}</Button>
          <p className="mt-1.5">{saved ? tr("Only missing locations are created.") : tr("Save the plan first, then create the locations.")}</p>
        </div>
      )}
      <p className="text-2xs text-muted-foreground">{tr("Drag any selected shape to move them all. Shift-click adds or removes a shape. Drag on empty space to select an area.")}</p>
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
        <h4 className="text-xs font-semibold">{tr("Background picture")}</h4>
        {!background && <Button variant="outline" size="sm" disabled={!canUpload || busy} onClick={() => input.current?.click()}><Upload /> {tr("Add")}</Button>}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={tr("Background picture file")} onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ""; }} />
      {!background ? (
        <p className="text-2xs text-muted-foreground">{canUpload ? tr("Put the architect's drawing of the building under your plan and trace over it. PNG, JPEG or WebP, up to 5 MB.") : tr("Save the plan once, then you can add a picture of the building to draw over.")}</p>
      ) : (
        <>
          <div className="flex items-center gap-2 text-2xs text-muted-foreground"><ImageIcon className="size-3.5" /> {tr("A picture is under the plan. It is not part of the stock data.")}</div>
          <label className="block space-y-1">
            <span className="text-2xs font-medium text-muted-foreground">{tr("See-through (")}{Math.round(background.opacity * 100)}%)</span>
            <input aria-label={tr("Picture opacity")} type="range" min={5} max={100} value={Math.round(background.opacity * 100)} onChange={(e) => onChange({ opacity: Number(e.target.value) / 100 })} className="w-full" />
          </label>
          <div className="grid grid-cols-4 gap-2">
            <Field label="X (m)"><NumField label={tr("Picture X")} value={background.x} onCommit={(n) => onChange({ x: n })} /></Field>
            <Field label="Y (m)"><NumField label={tr("Picture Y")} value={background.y} onCommit={(n) => onChange({ y: n })} /></Field>
            <Field label={tr("Width")}><NumField label={tr("Picture width")} value={background.w} min={1} max={5000} onCommit={(n) => onChange({ w: n, h: Math.round((n * background.h / background.w) * 100) / 100 })} /></Field>
            <Field label={tr("Height")}><NumField label={tr("Picture height")} value={background.h} min={1} max={5000} onCommit={(n) => onChange({ h: n, w: Math.round((n * background.w / background.h) * 100) / 100 })} /></Field>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" onClick={() => { const h = Math.round((planW * background.h / background.w) * 100) / 100; onChange({ x: 0, y: 0, w: planW, h }); }}>{tr("Fit to width")}</Button>
            <Button variant="outline" size="sm" onClick={() => onChange({ x: 0, y: 0, w: planW, h: planH })}>{tr("Stretch to plan")}</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={onRemove}><Trash2 /> {tr("Remove")}</Button>
          </div>
          <p className="text-2xs text-muted-foreground">{tr("Size it so a known wall matches its real length in metres.")}</p>
        </>
      )}
    </div>
  );
}

export const BG_MAX_BYTES = MAX_BYTES;
