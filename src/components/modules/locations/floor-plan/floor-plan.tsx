"use client";

import * as React from "react";
import { Hand, MousePointer2, Pencil, Redo2, Save, Search, Square, Type, Undo2, X, Boxes, Minus } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { api, apiSession } from "@/lib/api-session";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { MapLegend } from "../warehouse-map";
import { PlanCanvas, type Tool } from "./plan-canvas";
import { BayInspector, ItemEditor, PlanSettingsEditor } from "./plan-inspector";
import { bayKey, bayOccupancy, commit, duplicate, problems as findProblems, redo, rotate, startHistory, STORAGE_TYPES, undo, type History, type PlanDoc, type PlanItem, type PlanSettings, type StorageType } from "@/lib/domain/floor-plan";
import type { Location } from "@/types";

interface Draft { items: PlanItem[]; widthM: number; heightM: number; gridM: number }
const toItem = (r: Record<string, unknown>): PlanItem => ({ id: String(r.id), kind: r.kind as PlanItem["kind"], x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h), label: String(r.label ?? ""), props: (r.props as Record<string, unknown>) ?? {} });

const TOOLS: { tool: Tool; label: string; icon: React.ReactNode }[] = [
  { tool: "select", label: "Select", icon: <MousePointer2 /> },
  { tool: "zone", label: "Zone", icon: <Square /> },
  { tool: "rack", label: "Rack", icon: <Boxes /> },
  { tool: "wall", label: "Wall", icon: <Minus /> },
  { tool: "label", label: "Label", icon: <Type /> },
];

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
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [selectedBay, setSelectedBay] = React.useState<{ itemId: string; bay: number } | null>(null);
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const editingRef = React.useRef(editing);
  editingRef.current = editing;

  const reload = React.useCallback(async () => {
    if (!siteId) return;
    try {
      const r = await api.layout(siteId);
      setDoc({ layout: r.layout, items: r.items.map(toItem), placements: r.placements });
      setError("");
    } catch (e) { setError((e as Error).message || "Could not load the floor plan."); }
  }, [siteId]);

  // Load on arrival, and again when stock or locations change (someone else working), unless the plan is being edited.
  React.useEffect(() => { setDoc(null); setEditing(false); setSelectedId(null); setSelectedBay(null); void reload(); }, [siteId, reload]);
  React.useEffect(() => { if (!editingRef.current) void reload(); }, [locations, reload]);

  const draft = editing && hist ? hist.present : null;
  const items = React.useMemo(() => (editing ? (preview ?? draft?.items ?? []) : (doc?.items ?? [])), [editing, preview, draft, doc]);
  const settings = React.useMemo<PlanSettings>(
    () => (editing && draft ? { widthM: draft.widthM, heightM: draft.heightM, gridM: draft.gridM, revision: doc?.layout.revision ?? 0 } : (doc?.layout ?? { widthM: 60, heightM: 40, gridM: 0.5, revision: 0 })),
    [editing, draft, doc]
  );
  const savedIds = React.useMemo(() => new Set((doc?.items ?? []).map((i) => i.id)), [doc]);

  const bays = React.useMemo(() => (doc ? bayOccupancy(doc.placements, locations) : new Map()), [doc, locations]);
  const placedIds = React.useMemo(() => new Set((doc?.placements ?? []).map((p) => p.locationId)), [doc]);
  const unplaced = React.useMemo(() => locations.filter((l) => !placedIds.has(l.id)), [locations, placedIds]);

  const highlight = React.useMemo(() => {
    const t = query.trim().toLowerCase();
    if (t.length < 2 || !doc) return null;
    const codes = new Set<string>();
    inventory.forEach((r) => (r.sku.toLowerCase().includes(t) || r.productName.toLowerCase().includes(t)) && codes.add(r.locationCode));
    locations.forEach((l) => l.code.toLowerCase().includes(t) && codes.add(l.code));
    const byId = new Map(locations.filter((l) => codes.has(l.code)).map((l) => [l.id, l]));
    const out = new Set<string>();
    doc.placements.forEach((p) => byId.has(p.locationId) && out.add(bayKey(p.itemId, p.bay)));
    return out;
  }, [query, inventory, locations, doc]);

  const issues = React.useMemo(() => (editing ? findProblems(items, settings) : []), [editing, items, settings]);
  const problemIds = React.useMemo(() => new Set(issues.flatMap((p) => (p.itemId ? [p.itemId] : []))), [issues]);
  const dirty = !!(editing && hist && doc && JSON.stringify({ items: hist.present.items, w: hist.present.widthM, h: hist.present.heightM, g: hist.present.gridM }) !== JSON.stringify({ items: doc.items, w: doc.layout.widthM, h: doc.layout.heightM, g: doc.layout.gridM }));

  const startEditing = () => {
    if (!doc) return;
    setHist(startHistory<Draft>({ items: doc.items.map((i) => ({ ...i, props: { ...i.props } })), widthM: doc.layout.widthM, heightM: doc.layout.heightM, gridM: doc.layout.gridM }));
    setEditing(true); setTool("select"); setSelectedBay(null);
  };
  const stopEditing = () => { setEditing(false); setHist(null); setPreview(null); setTool("select"); setSelectedId(null); };
  const discard = () => {
    if (!dirty) return stopEditing();
    confirm({ title: "Discard your changes?", description: "The plan goes back to the last saved version.", confirmLabel: "Discard", tone: "danger", onConfirm: stopEditing });
  };

  const apply = (next: Partial<Draft>) => setHist((h) => (h ? commit(h, { ...h.present, ...next }) : h));
  const commitItems = (next: PlanItem[], selectId?: string) => { setPreview(null); apply({ items: next }); if (selectId) setSelectedId(selectId); };
  const selected = items.find((i) => i.id === selectedId) ?? null;
  const changeSelected = (next: PlanItem) => apply({ items: items.map((i) => (i.id === next.id ? next : i)) });
  const removeSelected = () => { if (!selected) return; apply({ items: items.filter((i) => i.id !== selected.id) }); setSelectedId(null); };
  const duplicateSelected = () => { if (!selected) return; const c = duplicate(selected, items, settings.gridM); apply({ items: [...items, c] }); setSelectedId(c.id); };
  const rotateSelected = () => { if (selected) changeSelected(rotate(selected, settings.gridM)); };

  const save = async () => {
    if (!siteId || !hist || !doc) return;
    const blocking = issues.find((p) => p.blocking);
    if (blocking) { toast.error(blocking.message); if (blocking.itemId) setSelectedId(blocking.itemId); return; }
    setBusy(true);
    try {
      const r = await api.saveLayout(siteId, { revision: doc.layout.revision, widthM: hist.present.widthM, heightM: hist.present.heightM, gridM: hist.present.gridM, items: hist.present.items });
      toast.success(r.unplaced ? `Plan saved. ${r.unplaced} location${r.unplaced === 1 ? " is" : "s are"} no longer on the plan.` : "Plan saved");
      await reload();
      stopEditing();
    } catch (e) { toast.error((e as Error).message || "Could not save the plan."); }
    finally { setBusy(false); }
  };

  const generate = async () => {
    if (!siteId || !selected) return;
    setBusy(true);
    try {
      const r = await api.generateRackLocations(siteId, selected.id);
      toast.success(r.created + r.adopted ? `${r.created} location${r.created === 1 ? "" : "s"} created${r.adopted ? `, ${r.adopted} existing placed` : ""}` : "Every location of this rack already exists");
      await apiSession.refresh();
      await reload();
    } catch (e) { toast.error((e as Error).message || "Could not create the locations."); }
    finally { setBusy(false); }
  };

  // Keyboard: delete, nudge, duplicate, rotate, undo/redo, escape.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!editing || !hist) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); setHist(e.shiftKey ? redo(hist) : undo(hist)); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); setHist(redo(hist)); return; }
    if (e.key === "Escape") { setTool("select"); setSelectedId(null); return; }
    if (!selected) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSelected(); }
    else if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSelected(); }
    else if (e.key.toLowerCase() === "r" && !mod) { e.preventDefault(); rotateSelected(); }
    else if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const s = e.shiftKey ? settings.gridM * 5 : settings.gridM;
      const dx = e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, dy = e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0;
      changeSelected({ ...selected, x: Math.max(0, Math.min(settings.widthM - selected.w, Math.round((selected.x + dx) * 100) / 100)), y: Math.max(0, Math.min(settings.heightM - selected.h, Math.round((selected.y + dy) * 100) / 100)) });
    }
  };

  if (!siteId) return <Card><CardContent className="py-8 text-sm text-muted-foreground">The floor plan needs the live server. Sign in with a company account.</CardContent></Card>;
  if (error && !doc) return <Card><CardContent className="space-y-2 py-8 text-sm"><p className="text-destructive">{error}</p><Button size="sm" variant="outline" onClick={() => void reload()}>Try again</Button></CardContent></Card>;
  if (!doc) return <Card><CardContent className="py-10 text-sm text-muted-foreground">Loading the floor plan…</CardContent></Card>;

  const empty = doc.items.length === 0 && !editing;
  const selBay = selectedBay && !editing ? selectedBay : null;
  const bayRack = selBay ? items.find((i) => i.id === selBay.itemId) : null;

  return (
    <Card>
      <CardHeader
        title={`${warehouse.name} — floor plan`}
        description={editing ? "Editing. Nothing is shared until you save." : "Colour shows how full each bay is. Click a bay for its levels, or search a product to find where it is."}
        actions={
          editing ? (
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!hist?.past.length} onClick={() => hist && setHist(undo(hist))}><Undo2 /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!hist?.future.length} onClick={() => hist && setHist(redo(hist))}><Redo2 /></Button>
              <Button variant="outline" size="sm" onClick={discard}>Discard</Button>
              <Button size="sm" onClick={save} disabled={busy || !dirty}><Save /> {busy ? "Saving…" : "Save plan"}</Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input type="search" aria-label="Locate SKU or location on the floor plan" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Locate SKU or location…" className="h-7 pl-8 pr-7 text-xs" />
                {query && <button onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label="Clear"><X className="size-3" /></button>}
              </div>
              {canEdit && <Button size="sm" onClick={startEditing}><Pencil /> Edit plan</Button>}
            </div>
          )
        }
      />
      <CardContent className="space-y-3" onKeyDown={onKeyDown}>
        {editing && (
          <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Drawing tools">
            {TOOLS.map((t) => (
              <Button key={t.tool} size="sm" variant={tool === t.tool ? "default" : "outline"} aria-pressed={tool === t.tool} onClick={() => { setTool(t.tool); if (t.tool !== "select") setSelectedId(null); }}>{t.icon} {t.label}</Button>
            ))}
            {(tool === "rack" || tool === "zone") && (
              <select aria-label="Storage type for the next shape" className="h-8 rounded-md border border-input bg-surface px-2 text-[13px]" value={rackType} onChange={(e) => setRackType(e.target.value as StorageType)}>
                {STORAGE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            )}
            <span className="ml-1 inline-flex items-center gap-1 text-2xs text-muted-foreground"><Hand className="size-3" /> {tool === "select" ? "Drag shapes to move them; drag empty space to pan" : `Drag on the plan to draw a ${tool}`}</span>
          </div>
        )}

        {empty && (
          <div className="rounded-md border border-dashed bg-subtle p-4 text-sm">
            <p className="font-medium">No floor plan has been drawn for this warehouse yet.</p>
            <p className="mt-1 text-muted-foreground">{canEdit ? "Press “Edit plan”, draw the walls, the zones and the racks, then create each rack's locations. The stock appears on the plan as soon as it is put away." : "A manager can draw it from the Edit plan button."}</p>
          </div>
        )}

        <div className="grid gap-3 lg:grid-cols-[1fr_300px]">
          <div className="min-w-0 space-y-2" tabIndex={-1}>
            <PlanCanvas
              settings={settings}
              items={items}
              editing={editing}
              tool={tool}
              rackType={rackType}
              selectedId={selectedId}
              selectedBay={selBay}
              bays={bays}
              highlight={highlight}
              problemIds={problemIds}
              onSelect={(id) => { setSelectedId(id); if (!id || id !== selBay?.itemId) setSelectedBay(null); }}
              onBayClick={(itemId, bay) => setSelectedBay({ itemId, bay })}
              onPreview={setPreview}
              onCommit={commitItems}
              onToolDone={() => setTool("select")}
            />
            <MapLegend />
          </div>
          <aside className="space-y-3 rounded-md border bg-surface p-3 lg:max-h-[640px] lg:overflow-y-auto" aria-label="Details">
            {editing ? (
              selected ? (
                <ItemEditor item={selected} saved={savedIds.has(selected.id) && !dirty} busy={busy} onChange={changeSelected} onDelete={removeSelected} onDuplicate={duplicateSelected} onRotate={rotateSelected} onGenerate={generate} />
              ) : (
                <PlanSettingsEditor settings={settings} onChange={(s) => apply({ ...(s.widthM !== undefined ? { widthM: s.widthM } : {}), ...(s.heightM !== undefined ? { heightM: s.heightM } : {}), ...(s.gridM !== undefined ? { gridM: s.gridM } : {}) })} problems={issues} unplacedCount={unplaced.length} unplaced={unplaced.map((l) => l.code)} />
              )
            ) : bayRack && selBay ? (
              <BayInspector rack={bayRack} bay={selBay.bay} info={bays.get(bayKey(bayRack.id, selBay.bay))} inventory={inventory} onOpen={(code) => onOpenLocation(String(code))} />
            ) : (
              <ViewSummary doc={doc} placed={placedIds.size} unplaced={unplaced} locations={locations} />
            )}
          </aside>
        </div>
      </CardContent>
      {dialog}
    </Card>
  );
}

function ViewSummary({ doc, placed, unplaced, locations }: { doc: PlanDoc; placed: number; unplaced: Location[]; locations: Location[] }) {
  const racks = doc.items.filter((i) => i.kind === "rack").length, zones = doc.items.filter((i) => i.kind === "zone");
  const onPlan = locations.filter((l) => doc.placements.some((p) => p.locationId === l.id));
  const cap = onPlan.reduce((s, l) => s + l.capacity, 0), occ = onPlan.reduce((s, l) => s + l.occupied, 0);
  return (
    <div className="space-y-3" data-testid="plan-summary">
      <h3 className="text-sm font-semibold">On this plan</h3>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div><dt className="text-muted-foreground">Zones</dt><dd className="text-base font-semibold tabular">{zones.length}</dd></div>
        <div><dt className="text-muted-foreground">Racks</dt><dd className="text-base font-semibold tabular">{racks}</dd></div>
        <div><dt className="text-muted-foreground">Locations placed</dt><dd className="text-base font-semibold tabular">{placed.toLocaleString("en-US")}</dd></div>
        <div><dt className="text-muted-foreground">Utilization</dt><dd className="text-base font-semibold tabular">{cap ? `${((occ / cap) * 100).toFixed(0)}%` : "—"}</dd></div>
      </dl>
      {unplaced.length > 0 && <p className="rounded-md border bg-subtle p-2.5 text-xs text-muted-foreground"><span className="font-semibold text-foreground">{unplaced.length.toLocaleString("en-US")}</span> location{unplaced.length === 1 ? " is" : "s are"} not on the plan yet. They still work; they just are not drawn.</p>}
      <p className="text-xs text-muted-foreground">Click a bay to see its levels and what is stored in each. Scroll to zoom and drag the background to move around.</p>
    </div>
  );
}
