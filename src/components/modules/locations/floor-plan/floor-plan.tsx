"use client";

import * as React from "react";
import { Boxes, CircleDot, DoorOpen, Flame, Hand, Maximize, Minimize, Minus, MousePointer2, Pencil, Redo2, Save, Search, Square, Type, Undo2, X, Layers as LayersIcon } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { api, apiSession } from "@/lib/api-session";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { MapLegend } from "../warehouse-map";
import { PlanCanvas, type HeatMode, type Tool } from "./plan-canvas";
import { BayInspector, ItemEditor, PlanSettingsEditor } from "./plan-inspector";
import { BackgroundEditor, BG_MAX_BYTES, MultiEditor, RepeatDialog, TemplatePicker } from "./plan-dialogs";
import {
  activityByBay, align as alignItems, bayKey, bayOccupancy, bbox, commit, distribute as distributeItems, duplicate, HOT_RAMP, hotThresholds, problems as findProblems, rackOccupancy, redo, rotate, startHistory, STORAGE_TYPES, undo,
  type AlignMode, type History, type PlanDoc, type PlanItem, type PlanSettings, type Rect, type StorageType,
} from "@/lib/domain/floor-plan";
import type { Location } from "@/types";
import { t, t as tr, tx } from "@/lib/i18n";

interface BgPlace { x: number; y: number; w: number; h: number; opacity: number }
interface Draft { items: PlanItem[]; widthM: number; heightM: number; gridM: number; background: BgPlace | null }
const toItem = (r: Record<string, unknown>): PlanItem => ({ id: String(r.id), kind: r.kind as PlanItem["kind"], x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h), label: String(r.label ?? ""), props: (r.props as Record<string, unknown>) ?? {} });
const place = (b: { x: number; y: number; w: number; h: number; opacity: number } | null): BgPlace | null => (b ? { x: b.x, y: b.y, w: b.w, h: b.h, opacity: b.opacity } : null);
const EMPTY: ReadonlySet<string> = new Set();

const TOOLS: { tool: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { tool: "select", label: "Select", key: "V", icon: <MousePointer2 /> },
  { tool: "hand", label: "Hand", key: "H", icon: <Hand /> },
  { tool: "zone", label: "Zone", key: "Z", icon: <Square /> },
  { tool: "rack", label: "Rack", key: "R", icon: <Boxes /> },
  { tool: "wall", label: "Wall", key: "W", icon: <Minus /> },
  { tool: "door", label: "Door", key: "D", icon: <DoorOpen /> },
  { tool: "column", label: "Column", key: "C", icon: <CircleDot /> },
  { tool: "label", label: "Label", key: "T", icon: <Type /> },
];
const KEY_TOOL: Record<string, Tool> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.tool]));
const HINT: Record<Tool, string> = {
  select: "Click a shape to select it, drag to move it. Drag on empty space to select an area. Hold Space to move around.",
  hand: "Drag to move around the plan.",
  zone: "Drag on the plan to draw a zone.", rack: "Drag along the floor to draw a rack.", wall: "Drag to draw a wall.", door: "Click to place a door, or drag along a wall.", column: "Click to place a column.", label: "Click to place a text label.",
};

export function FloorPlan({ onOpenLocation }: { onOpenLocation: (code: string) => void }) {
  const { warehouse, locations, inventory } = useWms();
  const { can } = useAuth();
  const canEdit = can("layout.edit");
  const siteId = apiSession.siteIds.get(warehouse.id) ?? null;
  const { confirm, dialog } = useConfirm();

  const [doc, setDoc] = React.useState<PlanDoc | null>(null);
  const [error, setError] = React.useState("");
  const [editing, setEditing] = React.useState(false);
  const [hist, setHist] = React.useState<History<Draft> | null>(null);
  const [preview, setPreview] = React.useState<PlanItem[] | null>(null);
  const [tool, setTool] = React.useState<Tool>("select");
  const [rackType, setRackType] = React.useState<StorageType>("pallet");
  const [selectedIds, setSelectedIds] = React.useState<ReadonlySet<string>>(EMPTY);
  const [selectedBay, setSelectedBay] = React.useState<{ itemId: string; bay: number } | null>(null);
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [mode, setMode] = React.useState<HeatMode>("occupancy");
  const [activityRows, setActivityRows] = React.useState<{ locationId: string; units: number }[] | null>(null);
  const [focus, setFocus] = React.useState<{ rect: Rect; key: number } | null>(null);
  const [full, setFull] = React.useState(false);
  const [repeatOpen, setRepeatOpen] = React.useState(false);
  const editingRef = React.useRef(editing);
  editingRef.current = editing;

  const reload = React.useCallback(async () => {
    if (!siteId) return null;
    try {
      const r = await api.layout(siteId);
      const next: PlanDoc = { layout: r.layout, items: r.items.map(toItem), placements: r.placements, background: r.background };
      setDoc(next);
      setError("");
      return next;
    } catch (e) { setError((e as Error).message || tr("Could not load the floor plan.")); return null; }
  }, [siteId]);

  // Load on arrival, and again when stock or locations change (someone else working), unless the plan is being edited.
  React.useEffect(() => { setDoc(null); setEditing(false); setSelectedIds(EMPTY); setSelectedBay(null); setActivityRows(null); setMode("occupancy"); void reload(); }, [siteId, reload]);
  React.useEffect(() => { if (!editingRef.current) void reload(); }, [locations, reload]);

  // The picking-activity map is loaded the first time it is asked for.
  React.useEffect(() => {
    if (mode !== "activity" || !siteId || activityRows) return;
    api.layoutActivity(siteId, 30).then((r) => setActivityRows(r.locations)).catch(() => { toast.error(tr("Could not load the picking activity.")); setMode("occupancy"); });
  }, [mode, siteId, activityRows]);

  const draft = editing && hist ? hist.present : null;
  const items = React.useMemo(() => (editing ? (preview ?? draft?.items ?? []) : (doc?.items ?? [])), [editing, preview, draft, doc]);
  const settings = React.useMemo<PlanSettings>(
    () => (editing && draft ? { widthM: draft.widthM, heightM: draft.heightM, gridM: draft.gridM, revision: doc?.layout.revision ?? 0 } : (doc?.layout ?? { widthM: 60, heightM: 40, gridM: 0.5, revision: 0 })),
    [editing, draft, doc]
  );
  const savedIds = React.useMemo(() => new Set((doc?.items ?? []).map((i) => i.id)), [doc]);

  const bays = React.useMemo(() => (doc ? bayOccupancy(doc.placements, locations) : new Map()), [doc, locations]);
  const racks = React.useMemo(() => rackOccupancy(bays), [bays]);
  const placedIds = React.useMemo(() => new Set((doc?.placements ?? []).map((p) => p.locationId)), [doc]);
  const unplaced = React.useMemo(() => locations.filter((l) => !placedIds.has(l.id)), [locations, placedIds]);
  const activity = React.useMemo(() => (doc && activityRows ? activityByBay(doc.placements, activityRows) : null), [doc, activityRows]);
  const cuts = React.useMemo(() => hotThresholds(activity ? [...activity.values()] : []), [activity]);

  const matches = React.useMemo(() => {
    const t = query.trim().toLowerCase();
    if (t.length < 2 || !doc) return null;
    const codes = new Set<string>();
    inventory.forEach((r) => (r.sku.toLowerCase().includes(t) || r.productName.toLowerCase().includes(t)) && codes.add(r.locationCode));
    locations.forEach((l) => l.code.toLowerCase().includes(t) && codes.add(l.code));
    const byId = new Map(locations.filter((l) => codes.has(l.code)).map((l) => [l.id, l]));
    const keys = new Set<string>(), rackIds = new Set<string>();
    doc.placements.forEach((p) => { if (byId.has(p.locationId)) { keys.add(bayKey(p.itemId, p.bay)); rackIds.add(p.itemId); } });
    return { keys, rackIds, onPlan: keys.size, total: codes.size };
  }, [query, inventory, locations, doc]);
  const highlight = matches?.keys ?? null;

  const issues = React.useMemo(() => (editing ? findProblems(items, settings) : []), [editing, items, settings]);
  const problemIds = React.useMemo(() => new Set(issues.flatMap((p) => (p.itemId ? [p.itemId] : []))), [issues]);
  const dirty = !!(editing && hist && hist.past.length > 0);

  const selectedItems = React.useMemo(() => items.filter((i) => selectedIds.has(i.id)), [items, selectedIds]);
  const only = selectedItems.length === 1 ? selectedItems[0] : null;
  const selectedRacks = selectedItems.filter((i) => i.kind === "rack");

  const flyTo = (rect: Rect | null) => rect && setFocus({ rect, key: Date.now() });
  const zones = React.useMemo(() => (doc?.items ?? []).filter((i) => i.kind === "zone"), [doc]);

  const startEditing = () => {
    if (!doc) return;
    setHist(startHistory<Draft>({ items: doc.items.map((i) => ({ ...i, props: { ...i.props } })), widthM: doc.layout.widthM, heightM: doc.layout.heightM, gridM: doc.layout.gridM, background: place(doc.background) }));
    setEditing(true); setTool("select"); setSelectedBay(null); setSelectedIds(EMPTY); setMode("occupancy");
  };
  const startFromTemplate = (planItems: PlanItem[], w: number, h: number) => {
    if (!doc) return;
    const base = startHistory<Draft>({ items: [], widthM: doc.layout.widthM, heightM: doc.layout.heightM, gridM: doc.layout.gridM, background: place(doc.background) });
    setHist(commit(base, { ...base.present, items: planItems, widthM: w, heightM: h }));
    setEditing(true); setTool("select"); setSelectedBay(null); setSelectedIds(EMPTY);
    setFocus(null);
  };
  const stopEditing = () => { setEditing(false); setHist(null); setPreview(null); setTool("select"); setSelectedIds(EMPTY); setRepeatOpen(false); };
  const discard = () => {
    if (!dirty) return stopEditing();
    confirm({ title: t("Discard your changes?"), description: t("The plan goes back to the last saved version."), confirmLabel: t("Discard"), tone: "danger", onConfirm: stopEditing });
  };

  const apply = (next: Partial<Draft>) => setHist((h) => (h ? commit(h, { ...h.present, ...next }) : h));
  const commitItems = (next: PlanItem[], selectIds?: string[]) => { setPreview(null); apply({ items: next }); if (selectIds) setSelectedIds(new Set(selectIds)); };
  const changeSelected = (next: PlanItem) => apply({ items: items.map((i) => (i.id === next.id ? next : i)) });
  const removeSelected = () => { if (!selectedIds.size) return; apply({ items: items.filter((i) => !selectedIds.has(i.id)) }); setSelectedIds(EMPTY); };
  const duplicateSelected = () => {
    if (!selectedItems.length) return;
    const all = [...items], copies: PlanItem[] = [];
    for (const s of selectedItems) { const c = duplicate(s, all, settings.gridM); all.push(c); copies.push(c); }
    apply({ items: all }); setSelectedIds(new Set(copies.map((c) => c.id)));
  };
  const rotateSelected = () => { if (only) changeSelected(rotate(only, settings.gridM)); };
  const nudge = (dx: number, dy: number) => {
    if (!selectedItems.length) return;
    const box = bbox(selectedItems)!;
    const mx = Math.max(-box.x, Math.min(settings.widthM - box.x - box.w, dx)), my = Math.max(-box.y, Math.min(settings.heightM - box.y - box.h, dy));
    apply({ items: items.map((i) => (selectedIds.has(i.id) ? { ...i, x: Math.round((i.x + mx) * 100) / 100, y: Math.round((i.y + my) * 100) / 100 } : i)) });
  };

  const save = async () => {
    if (!siteId || !hist || !doc) return;
    const blocking = issues.find((p) => p.blocking);
    if (blocking) { toast.error(blocking.message); if (blocking.itemId) setSelectedIds(new Set([blocking.itemId])); return; }
    setBusy(true);
    try {
      const d = hist.present;
      const r = await api.saveLayout(siteId, { revision: doc.layout.revision, widthM: d.widthM, heightM: d.heightM, gridM: d.gridM, items: d.items, ...(d.background ? { background: d.background } : {}) });
      toast.success(r.unplaced ? tr("Plan saved. {unplaced} location{v1} no longer on the plan.", { unplaced: r.unplaced, v1: r.unplaced === 1 ? " is" : "s are" }) : tr("Plan saved"));
      await reload();
      stopEditing();
    } catch (e) { toast.error((e as Error).message || tr("Could not save the plan.")); }
    finally { setBusy(false); }
  };

  const generate = async () => {
    if (!siteId || !only) return;
    setBusy(true);
    try {
      const r = await api.generateRackLocations(siteId, only.id);
      toast.success(r.created + r.adopted ? tr("{created} location{v1} created{v2}", { created: r.created, v1: r.created === 1 ? "" : "s", v2: r.adopted ? `, ${r.adopted} existing placed` : "" }) : tr("Every location of this rack already exists"));
      await apiSession.refresh();
      await reload();
    } catch (e) { toast.error((e as Error).message || tr("Could not create the locations.")); }
    finally { setBusy(false); }
  };

  /** Many racks at once, sent in parts so a whole warehouse never exceeds what one request may create. */
  const generateMany = async (list: PlanItem[]) => {
    if (!siteId || !list.length) return;
    setBusy(true);
    let created = 0, adopted = 0;
    try {
      const parts: string[][] = [[]];
      let slots = 0;
      for (const r of list) {
        const n = (Number(r.props.bays) || 1) * (Number(r.props.levels) || 1);
        if (slots + n > 40_000 || parts[parts.length - 1].length >= 1500) { parts.push([]); slots = 0; }
        parts[parts.length - 1].push(r.id); slots += n;
      }
      for (let i = 0; i < parts.length; i++) {
        if (parts.length > 1) toast.message(tr("Creating locations… part {v0} of {length}", { v0: i + 1, length: parts.length }), { id: "gen-progress" });
        const r = await api.generateLocations(siteId, parts[i]);
        created += r.created; adopted += r.adopted;
      }
      toast.dismiss("gen-progress");
      toast.success(created + adopted ? tr("{v0} location{v1} created{v2}", { v0: created.toLocaleString("en-US"), v1: created === 1 ? "" : "s", v2: adopted ? `, ${adopted.toLocaleString("en-US")} existing placed` : "" }) : tr("Every location already exists"));
      await apiSession.refresh();
      await reload();
    } catch (e) {
      toast.dismiss("gen-progress");
      toast.error(`${(e as Error).message || "Could not create the locations."}${created ? ` (${created.toLocaleString("en-US")} were created before it stopped.)` : ""}`);
    } finally { setBusy(false); }
  };

  const uploadBackground = async (file: File) => {
    if (!siteId) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return void toast.error(tr("Use a PNG, JPEG or WebP picture."));
    if (file.size > BG_MAX_BYTES) return void toast.error(tr("The picture must be at most 5 MB. Export it smaller, or as JPEG."));
    setBusy(true);
    try {
      const url = URL.createObjectURL(file);
      const aspect = await new Promise<number>((res, rej) => { const im = new Image(); im.onload = () => res(im.naturalWidth / Math.max(1, im.naturalHeight)); im.onerror = () => rej(new Error("That picture could not be read.")); im.src = url; }).finally(() => URL.revokeObjectURL(url));
      const data = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] ?? ""); fr.onerror = () => rej(new Error("That picture could not be read.")); fr.readAsDataURL(file); });
      await api.uploadBackground(siteId, { mime: file.type, data, aspect });
      const next = await reload();
      setHist((h) => (h ? { ...h, present: { ...h.present, background: place(next?.background ?? null) } } : h));
      toast.success(tr("Picture added. Size it so a known wall matches its real length."));
    } catch (e) { toast.error((e as Error).message || tr("Could not add the picture.")); }
    finally { setBusy(false); }
  };
  const removeBackground = async () => {
    if (!siteId) return;
    setBusy(true);
    try {
      await api.removeBackground(siteId);
      const next = await reload();
      setHist((h) => (h ? { ...h, present: { ...h.present, background: place(next?.background ?? null) } } : h));
    } catch (e) { toast.error((e as Error).message || tr("Could not remove the picture.")); }
    finally { setBusy(false); }
  };

  // Keyboard: tools, delete, nudge, duplicate, rotate, select all, undo/redo, escape.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!editing || !hist) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z") { e.preventDefault(); setHist(e.shiftKey ? redo(hist) : undo(hist)); return; }
    if (mod && k === "y") { e.preventDefault(); setHist(redo(hist)); return; }
    if (mod && k === "a") { e.preventDefault(); setSelectedIds(new Set(items.map((i) => i.id))); return; }
    if (e.key === "Escape") { setTool("select"); setSelectedIds(EMPTY); return; }
    if (!mod && !e.shiftKey && !e.altKey && KEY_TOOL[k] && k.length === 1) { e.preventDefault(); setTool(KEY_TOOL[k]); if (KEY_TOOL[k] !== "select") setSelectedIds(EMPTY); return; }
    if (!selectedItems.length) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSelected(); }
    else if (mod && k === "d") { e.preventDefault(); duplicateSelected(); }
    else if (k === "r" && e.shiftKey && !mod) { e.preventDefault(); rotateSelected(); }
    else if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const s = e.shiftKey ? settings.gridM * 5 : settings.gridM;
      nudge(e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0);
    }
  };

  if (!siteId) return <Card><CardContent className="py-8 text-sm text-muted-foreground">{tr("The floor plan needs the live server. Sign in with a company account.")}</CardContent></Card>;
  if (error && !doc) return <Card><CardContent className="space-y-2 py-8 text-sm"><p className="text-destructive">{error}</p><Button size="sm" variant="outline" onClick={() => void reload()}>{tr("Try again")}</Button></CardContent></Card>;
  if (!doc) return <Card><CardContent className="py-10 text-sm text-muted-foreground">{tr("Loading the floor plan…")}</CardContent></Card>;

  const empty = doc.items.length === 0 && !editing;
  const selBay = selectedBay && !editing ? selectedBay : null;
  const bayRack = selBay ? items.find((i) => i.id === selBay.itemId) : null;
  const bgNow = editing ? draft?.background ?? null : place(doc.background);
  const bgUrl = doc.background ? api.backgroundUrl(siteId, doc.background.version) : null;
  const background = bgNow && bgUrl ? { url: bgUrl, ...bgNow } : null;
  const allRacks = items.filter((i) => i.kind === "rack");
  const allSaved = !dirty && allRacks.length > 0 && allRacks.every((r) => savedIds.has(r.id));

  return (
    <Card className={full ? "fixed inset-0 z-40 overflow-auto rounded-none" : undefined}>
      <CardHeader
        title={tr("{name} — floor plan", { name: warehouse.name })}
        description={editing ? tr("Editing. Nothing is shared until you save.") : mode === "activity" ? tr("Colour shows how much was picked from each bay in the last 30 days. Darker means busier.") : tr("Colour shows how full each bay is. Click a bay for its levels, or search a product to find where it is.")}
        actions={
          editing ? (
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="icon-sm" aria-label={tr("Undo")} disabled={!hist?.past.length} onClick={() => hist && setHist(undo(hist))}><Undo2 /></Button>
              <Button variant="ghost" size="icon-sm" aria-label={tr("Redo")} disabled={!hist?.future.length} onClick={() => hist && setHist(redo(hist))}><Redo2 /></Button>
              <Button variant="outline" size="sm" onClick={discard}>{tr("Discard")}</Button>
              <Button size="sm" onClick={save} disabled={busy || !dirty}><Save /> {busy ? tr("Saving…") : tr("Save plan")}</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input type="search" aria-label={tr("Locate SKU or location on the floor plan")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Locate SKU or location…")} className="h-7 pl-8 pr-7 text-xs" />
                {query && <button onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label={tr("Clear")}><X className="size-3" /></button>}
              </div>
              <Button variant="outline" size="icon-sm" aria-label={full ? tr("Leave full screen") : tr("Full screen")} title={full ? tr("Leave full screen") : tr("Full screen")} onClick={() => setFull((f) => !f)}>{full ? <Minimize /> : <Maximize />}</Button>
              {canEdit && <Button size="sm" onClick={startEditing}><Pencil /> {tr("Edit plan")}</Button>}
            </div>
          )
        }
      />
      <CardContent className="space-y-3" onKeyDown={onKeyDown}>
        {editing && (
          <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label={tr("Drawing tools")}>
            {TOOLS.map((t) => (
              <Button key={t.tool} size="sm" variant={tool === t.tool ? "default" : "outline"} aria-pressed={tool === t.tool} aria-label={t.label} title={`${t.label} (${t.key})`} onClick={() => { setTool(t.tool); if (t.tool !== "select" && t.tool !== "hand") setSelectedIds(EMPTY); }}>{t.icon} {tx(t.label)}</Button>
            ))}
            {(tool === "rack" || tool === "zone") && (
              <select aria-label={tr("Storage type for the next shape")} className="h-8 rounded-md border border-input bg-surface px-2 text-[13px]" value={rackType} onChange={(e) => setRackType(e.target.value as StorageType)}>
                {STORAGE_TYPES.map((t) => <option key={t.value} value={t.value}>{tx(t.label)}</option>)}
              </select>
            )}
            <span className="basis-full truncate text-2xs text-muted-foreground" title={HINT[tool]}>{HINT[tool]}</span>
          </div>
        )}

        {!editing && !empty && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="view-tools">
            <div className="inline-flex rounded-md border bg-surface p-0.5" role="group" aria-label={tr("What the colours show")}>
              <button type="button" aria-pressed={mode === "occupancy"} onClick={() => setMode("occupancy")} className={`rounded px-2.5 py-1 text-xs font-medium ${mode === "occupancy" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}>{tr("How full")}</button>
              <button type="button" aria-pressed={mode === "activity"} onClick={() => setMode("activity")} className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${mode === "activity" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}><Flame className="size-3" /> {tr("Picking activity")}</button>
            </div>
            {zones.length > 1 && (
              <select aria-label={tr("Go to zone")} className="h-8 rounded-md border border-input bg-surface px-2 text-xs" value="" onChange={(e) => { const z = zones.find((x) => x.id === e.target.value); if (z) flyTo(z); }}>
                <option value="">{tr("Go to zone…")}</option>
                {zones.map((z) => <option key={z.id} value={z.id}>{z.label || tr("Zone {v0}", { v0: String(z.props.code) })}</option>)}
              </select>
            )}
            {matches && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="search-results">
                <span className="text-muted-foreground">{matches.onPlan ? tr("Found in {size} rack{v1}:", { size: matches.rackIds.size, v1: matches.rackIds.size === 1 ? "" : "s" }) : matches.total ? tr("Found, but not on the plan.") : tr("Nothing found.")}</span>
                {[...matches.rackIds].slice(0, 8).map((id) => { const r = doc.items.find((i) => i.id === id); return r ? <button key={id} type="button" className="rounded-full border bg-surface px-2 py-0.5 font-mono text-2xs hover:bg-accent" onClick={() => flyTo(r)}>{String(r.props.prefix)}</button> : null; })}
                {matches.rackIds.size > 8 && <span className="text-muted-foreground">+{matches.rackIds.size - 8}</span>}
                {matches.rackIds.size > 0 && <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => flyTo(bbox(doc.items.filter((i) => matches.rackIds.has(i.id))))}>{tr("Show all")}</button>}
              </div>
            )}
          </div>
        )}

        {empty && (canEdit ? <TemplatePicker hasPlan={false} onStart={startFromTemplate} /> : (
          <div className="rounded-md border border-dashed bg-subtle p-4 text-sm">
            <p className="font-medium">{tr("No floor plan has been drawn for this warehouse yet.")}</p>
            <p className="mt-1 text-muted-foreground">{tr("A manager can draw it from the Edit plan button.")}</p>
          </div>
        ))}

        <div className={`grid gap-3 ${full ? "lg:grid-cols-[1fr_320px]" : "lg:grid-cols-[1fr_300px]"}`}>
          <div className="min-w-0 space-y-2" tabIndex={-1}>
            <PlanCanvas
              settings={settings}
              items={items}
              editing={editing}
              tool={tool}
              rackType={rackType}
              selectedIds={selectedIds}
              selectedBay={selBay}
              bays={bays}
              racks={racks}
              mode={mode}
              activity={activity}
              cuts={cuts}
              highlight={highlight}
              problemIds={problemIds}
              background={background}
              focus={focus}
              tall={full}
              onSelect={(ids) => { setSelectedIds(new Set(ids)); if (selBay && !(ids.length === 1 && ids[0] === selBay.itemId)) setSelectedBay(null); }}
              onBayClick={(itemId, bay) => setSelectedBay({ itemId, bay })}
              onPreview={setPreview}
              onCommit={commitItems}
              onToolDone={() => setTool("select")}
            />
            {!editing && mode === "activity" ? <ActivityLegend cuts={cuts} loaded={!!activity} /> : <MapLegend />}
          </div>
          <aside className={`space-y-3 rounded-md border bg-surface p-3 lg:overflow-y-auto ${full ? "lg:max-h-[calc(100vh-250px)]" : "lg:max-h-[760px]"}`} aria-label={tr("Details")}>
            {editing ? (
              only ? (
                <ItemEditor item={only} saved={savedIds.has(only.id) && !dirty} busy={busy} onChange={changeSelected} onDelete={removeSelected} onDuplicate={duplicateSelected} onRotate={rotateSelected} onGenerate={generate} onRepeat={only.kind === "rack" ? () => setRepeatOpen(true) : undefined} />
              ) : selectedItems.length > 1 ? (
                <MultiEditor
                  items={selectedItems} saved={!dirty && selectedRacks.every((r) => savedIds.has(r.id))} busy={busy}
                  onAlign={(m: AlignMode) => apply({ items: alignItems(items, selectedIds, m) })}
                  onDistribute={(axis) => apply({ items: distributeItems(items, selectedIds, axis) })}
                  onDuplicate={duplicateSelected} onDelete={removeSelected} onRepeat={null}
                  onGenerate={() => void generateMany(selectedRacks)}
                />
              ) : (
                <PlanSettingsEditor settings={settings} onChange={(s) => apply({ ...(s.widthM !== undefined ? { widthM: s.widthM } : {}), ...(s.heightM !== undefined ? { heightM: s.heightM } : {}), ...(s.gridM !== undefined ? { gridM: s.gridM } : {}) })} problems={issues} unplacedCount={unplaced.length} unplaced={unplaced.map((l) => l.code)}>
                  {allRacks.length > 1 && (
                    <div className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground" data-testid="generate-all">
                      <p><span className="font-semibold text-foreground">{allRacks.length.toLocaleString("en-US")}</span> {tr("racks,")} <span className="font-semibold text-foreground">{allRacks.reduce((n, r) => n + (Number(r.props.bays) || 1) * (Number(r.props.levels) || 1), 0).toLocaleString("en-US")}</span> {tr("locations in total.")}</p>
                      <Button size="sm" className="mt-2 w-full" disabled={!allSaved || busy} onClick={() => void generateMany(allRacks)}><LayersIcon /> {tr("Create locations for every rack")}</Button>
                      <p className="mt-1.5">{allSaved ? tr("Only missing locations are created; existing ones are left alone.") : tr("Save the plan first, then create the locations.")}</p>
                    </div>
                  )}
                  <BackgroundEditor
                    background={background ? { ...background, version: doc.background?.version ?? 0 } : null}
                    planW={settings.widthM} planH={settings.heightM} canUpload={doc.layout.revision > 0} busy={busy}
                    onUpload={(f) => void uploadBackground(f)} onRemove={() => void removeBackground()}
                    onChange={(b) => bgNow && apply({ background: { ...bgNow, ...b } })}
                  />
                </PlanSettingsEditor>
              )
            ) : bayRack && selBay ? (
              <BayInspector rack={bayRack} bay={selBay.bay} info={bays.get(bayKey(bayRack.id, selBay.bay))} inventory={inventory} onOpen={(code) => onOpenLocation(String(code))} />
            ) : (
              <ViewSummary doc={doc} placed={placedIds.size} unplaced={unplaced} locations={locations} />
            )}
          </aside>
        </div>
      </CardContent>
      <RepeatDialog open={repeatOpen} onOpenChange={setRepeatOpen} source={only?.kind === "rack" ? only : null} items={items} bounds={{ w: settings.widthM, h: settings.heightM }} onApply={(created) => { apply({ items: [...items, ...created] }); setSelectedIds(new Set(created.map((c) => c.id))); toast.success(tr("{v0} racks added", { v0: created.length.toLocaleString("en-US") })); }} />
      {dialog}
    </Card>
  );
}

function ActivityLegend({ cuts, loaded }: { cuts: number[]; loaded: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-2xs text-muted-foreground" data-testid="activity-legend">
      <span className="font-medium text-foreground">{tr("Picking activity, last 30 days")}</span>
      <span className="flex items-center gap-0.5">{HOT_RAMP.map((c) => <span key={c} className="h-3 w-5 border border-black/[0.06] first:rounded-l last:rounded-r" style={{ background: c }} />)}</span>
      <span>{!loaded ? tr("Loading…") : cuts.length ? tr("quiet → busiest (top bays above {v0} units)", { v0: cuts[3].toLocaleString("en-US") }) : tr("No picks recorded in this period")}</span>
    </div>
  );
}

function ViewSummary({ doc, placed, unplaced, locations }: { doc: PlanDoc; placed: number; unplaced: Location[]; locations: Location[] }) {
  const racks = doc.items.filter((i) => i.kind === "rack").length, zones = doc.items.filter((i) => i.kind === "zone");
  const onPlan = React.useMemo(() => { const ids = new Set(doc.placements.map((p) => p.locationId)); return locations.filter((l) => ids.has(l.id)); }, [doc.placements, locations]);
  const cap = onPlan.reduce((s, l) => s + l.capacity, 0), occ = onPlan.reduce((s, l) => s + l.occupied, 0);
  return (
    <div className="space-y-3" data-testid="plan-summary">
      <h3 className="text-sm font-semibold">{tr("On this plan")}</h3>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div><dt className="text-muted-foreground">{tr("Zones")}</dt><dd className="text-base font-semibold tabular">{zones.length}</dd></div>
        <div><dt className="text-muted-foreground">{tr("Racks")}</dt><dd className="text-base font-semibold tabular">{racks.toLocaleString("en-US")}</dd></div>
        <div><dt className="text-muted-foreground">{tr("Locations placed")}</dt><dd className="text-base font-semibold tabular">{placed.toLocaleString("en-US")}</dd></div>
        <div><dt className="text-muted-foreground">{tr("Utilization")}</dt><dd className="text-base font-semibold tabular">{cap ? `${((occ / cap) * 100).toFixed(0)}%` : "—"}</dd></div>
      </dl>
      {unplaced.length > 0 && <p className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground"><span className="font-semibold text-foreground">{unplaced.length.toLocaleString("en-US")}</span> {tr("location")}{unplaced.length === 1 ? tr(" is") : tr("s are")} {tr("not on the plan yet. They still work; they just are not drawn.")}</p>}
      <p className="text-xs text-muted-foreground">{tr("Click a bay to see its levels and what is stored in each. Scroll or pinch to zoom, drag the background to move around, and use the small map in the corner to jump across a big warehouse.")}</p>
    </div>
  );
}
