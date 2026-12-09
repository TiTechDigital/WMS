"use client";
import * as React from "react";
import { toast } from "sonner";
import { Barcode, Check, Copy, Download, FileText, Grid3x3, Image as ImageIcon, Magnet, Minus, Plus, Printer, QrCode, Redo2, Save, Square, Table2, Trash2, Type, Undo2, Wifi, ZoomIn, ZoomOut, Maximize } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useAuth } from "@/store/auth";
import { usePrint } from "@/hooks/use-print";
import { Canvas, DND_TYPE, Ruler, type DropPayload } from "./canvas";
import { Inspector } from "./inspector";
import { FormatsPanel } from "./formats-panel";
import { useEditor } from "./use-editor";
import { createDesign, deleteDesign, duplicateDesign, makeDefault, saveDesign, useBarcodeFormats, useDesigns, type StoredItem } from "@/lib/design-store";
import { defaultDesign, designIssues, fieldsOf, isDocKind, pageCount, prepareImages, renderDocumentHtml, renderZpl, SAMPLE_FIELDS, SAMPLE_ROWS, withGlobals, type BarcodeEl, type Design, type DesignKind, type ElementType, type Row } from "@/lib/design";
import { printDocumentHtml } from "@/lib/print-document";
import { t } from "@/lib/i18n";

type Tab = DesignKind | "barcode_format";
const TABS: { key: Tab; label: () => string }[] = [
  { key: "lpn", label: () => t("Pallet label") }, { key: "location", label: () => t("Location label") }, { key: "receipt", label: () => t("Receipt pallet label") }, { key: "item", label: () => t("Item label") },
  { key: "packing_slip", label: () => t("Packing slip") }, { key: "delivery_note", label: () => t("Delivery note") }, { key: "barcode_format", label: () => t("Barcode formats") },
];
const GRIDS = [0, 0.5, 1, 2, 5];
const longRows = (): Row[] => Array.from({ length: 60 }, (_, i) => ({ ...SAMPLE_ROWS[i % SAMPLE_ROWS.length], line: i + 1 }));

/** The label and document designer: pick what to design, then drag, resize and fill in fields until it looks right. */
export function DesignerView() {
  const { can } = useAuth();
  const [tab, setTab] = React.useState<Tab>("lpn");
  const canEdit = can("settings.edit");
  return (
    <div className="space-y-4">
      <PageHeader title={t("Label & Document Designer")} description={t("Design pallet labels, packing slips, delivery notes and barcode formats. What you see is what prints.")} />
      <div role="tablist" aria-label={t("What to design")} className="flex flex-wrap gap-1">
        {TABS.map((x) => (
          <button key={x.key} role="tab" aria-selected={tab === x.key} onClick={() => setTab(x.key)} className={`rounded-md border px-3 py-1.5 text-sm ${tab === x.key ? "border-primary bg-primary font-medium text-primary-foreground" : "border-border hover:bg-accent"}`}>{x.label()}</button>
        ))}
      </div>
      {!canEdit && <p className="rounded-md border border-border bg-surface p-2 text-sm text-muted-foreground">{t("You can look at the designs. Only an Admin can change them.")}</p>}
      {tab === "barcode_format" ? <FormatsPanel /> : <KindEditor key={tab} kind={tab} canEdit={canEdit} />}
    </div>
  );
}

function KindEditor({ kind, canEdit }: { kind: DesignKind; canEdit: boolean }) {
  const { designs, loaded } = useDesigns(kind);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const cur = designs.find((d) => d.id === openId) ?? designs.find((d) => d.isDefault) ?? designs[0] ?? null;
  const fail = (e: unknown) => toast.error((e as Error).message);
  const [pending, setPending] = React.useState(false);

  const pick = (id: string, dirty: boolean) => { if (dirty && !window.confirm(t("Discard the changes you have not saved?"))) return; setOpenId(id); };
  const guard = async (fn: () => Promise<unknown>) => { setPending(true); try { await fn(); } catch (e) { fail(e); } finally { setPending(false); } };

  if (!loaded) return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;
  if (!cur) {
    return (
      <Card>
        <CardHeader title={t("No design yet")} description={t("Until you save one, the app prints its standard layout.")} />
        <CardContent>
          {canEdit ? <Button disabled={pending} onClick={() => guard(async () => { setOpenId(await createDesign(kind, "Standard", defaultDesign(kind), true)); })}><Plus />{t("Start from the standard design")}</Button> : <p className="text-sm text-muted-foreground">{t("Ask an Admin to set one up.")}</p>}
        </CardContent>
      </Card>
    );
  }
  return <Workspace key={cur.id} item={cur} all={designs} canEdit={canEdit} onPick={pick} onChanged={setOpenId} guard={guard} pending={pending} kind={kind} />;
}

function Workspace({ item, all, canEdit, onPick, onChanged, guard, pending, kind }: { item: StoredItem; all: StoredItem[]; canEdit: boolean; onPick: (id: string, dirty: boolean) => void; onChanged: (id: string | null) => void; guard: (fn: () => Promise<unknown>) => Promise<void>; pending: boolean; kind: DesignKind }) {
  const ed = useEditor(item.design as Design);
  const formats = useBarcodeFormats();
  const print = usePrint();
  const doc = isDocKind(kind);
  const [zoom, setZoom] = React.useState(0);
  const [grid, setGrid] = React.useState(doc ? 0 : 1);
  const [snapOn, setSnapOn] = React.useState(true);
  const [longOrder, setLongOrder] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const box = React.useRef<HTMLDivElement>(null);
  const { design, sel, actions } = ed;

  const data = React.useMemo(() => ({ fields: withGlobals(SAMPLE_FIELDS[kind]), rows: doc ? (longOrder ? longRows() : SAMPLE_ROWS) : undefined }), [kind, doc, longOrder]);
  const pages = pageCount(design, data.rows);
  React.useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  const issues = designIssues(design);

  const fit = React.useCallback(() => {
    const w = box.current?.clientWidth ?? 800;
    setZoom(Math.max(1.5, Math.min(10, Math.floor(((w - 60) / design.page.w) * 10) / 10)));
  }, [design.page.w]);
  React.useEffect(() => { if (zoom === 0) fit(); }, [zoom, fit]);
  const z = zoom || 3;

  const save = () => guard(async () => { await saveDesign(item.id, design.name, design); ed.markSaved(); toast.success(t("Design saved")); });

  const onDrop = (p: DropPayload, at: { x: number; y: number }) => {
    const pos = { x: Math.max(0, Math.round(at.x)), y: Math.max(0, Math.round(at.y)) };
    if (p.field) { actions.add("text", { at: pos, field: p.field }); return; }
    if (p.format) { const f = formats.find((x) => x.id === p.format)?.format; if (f) actions.add("barcode", { at: pos, symbology: f.symbology, data: f.data, readable: f.readable }); return; }
    if (p.type === "line") { const id = actions.add("box", { at: pos, w: 60, h: 0.4 }); if (id) actions.patch([id], { fill: true, thickness: 0.4 }); return; }
    if (p.type === "qr") { actions.add("barcode", { at: pos, symbology: "qr", w: 20, h: 20, readable: false }); return; }
    if (p.type) actions.add(p.type as ElementType, { at: pos });
  };

  // Keyboard: the usual editor shortcuts, ignored while typing in a field.
  React.useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input,textarea,select,[contenteditable=true]")) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) ed.redo(); else ed.undo(); }
      else if (mod && k === "y") { e.preventDefault(); ed.redo(); }
      else if (mod && k === "s") { e.preventDefault(); if (ed.dirty && !issues.length) void save(); }
      else if (mod && k === "a") { e.preventDefault(); ed.setSel(design.elements.filter((x) => !x.hidden).map((x) => x.id)); }
      else if (mod && k === "d") { e.preventDefault(); if (sel.length) actions.duplicate(sel); }
      else if (mod && k === "c") { if (sel.length) actions.copy(sel); }
      else if (mod && k === "v") { e.preventDefault(); actions.paste(); }
      else if (k === "delete" || k === "backspace") { if (sel.length) { e.preventDefault(); actions.remove(sel); } }
      else if (k === "escape") ed.setSel([]);
      else if (k.startsWith("arrow") && sel.length) {
        e.preventDefault();
        const step = (e.shiftKey ? 10 : 1) * (grid > 0 ? grid : 0.5);
        actions.nudge(sel, k === "arrowleft" ? -step : k === "arrowright" ? step : 0, k === "arrowup" ? -step : k === "arrowdown" ? step : 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const testPrint = () => guard(async () => {
    if (issues.length) throw new Error(issues[0].message);
    if (doc) { await printDocumentHtml(renderDocumentHtml(design, data)); return; }
    await prepareImages(design);
    await print(renderZpl(design, data.fields), `${kind}-test.zpl`);
  });
  const downloadZpl = () => guard(async () => {
    await prepareImages(design);
    const blob = new Blob([renderZpl(design, data.fields)], { type: "text/plain" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${kind}-${design.name.replace(/\W+/g, "-")}.zpl`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const saveFormat = (b: BarcodeEl) => guard(async () => {
    const name = window.prompt(t("Name for this barcode format"), "")?.trim();
    if (!name) return;
    await createDesign("barcode_format", name, { symbology: b.symbology, data: b.data, readable: !!b.readable, ...(b.ec ? { ec: b.ec } : {}) } as never);
    toast.success(t("Barcode format saved"));
  });

  const palette: { type: string; icon: React.ReactNode; label: string; show: boolean }[] = [
    { type: "text", icon: <Type />, label: t("Text"), show: true }, { type: "barcode", icon: <Barcode />, label: t("Barcode"), show: true }, { type: "qr", icon: <QrCode />, label: t("QR code"), show: true },
    { type: "line", icon: <Minus />, label: t("Line"), show: true }, { type: "box", icon: <Square />, label: t("Box"), show: true }, { type: "image", icon: <ImageIcon />, label: t("Image"), show: true },
    { type: "table", icon: <Table2 />, label: t("Lines table"), show: doc }, { type: "rfid", icon: <Wifi />, label: t("RFID tag"), show: !doc },
  ];
  const addFromPalette = (type: string) => onDrop({ type }, { x: 5, y: 5 + (design.elements.length % 8) * 4 });

  return (
    <div className="grid gap-3 xl:grid-cols-[13rem_minmax(0,1fr)_17rem]">
      {/* Left: designs, elements and fields */}
      <div className="space-y-3">
        <Card>
          <CardHeader title={t("Designs")} />
          <CardContent className="space-y-1.5">
            <ul className="space-y-1" aria-label={t("Designs")}>
              {all.map((d) => (
                <li key={d.id}>
                  <button type="button" aria-current={d.id === item.id} onClick={() => onPick(d.id, ed.dirty)} className={`flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-sm ${d.id === item.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}>
                    <span className="truncate">{d.id === item.id ? design.name : d.name}</span>
                    {d.isDefault && <Badge tone="success">{t("In use")}</Badge>}
                  </button>
                </li>
              ))}
            </ul>
            {canEdit && (
              <div className="flex flex-wrap gap-1 pt-1">
                <Button size="sm" variant="outline" disabled={pending} onClick={() => guard(async () => { const n = all.length + 1; onChanged(await createDesign(kind, `Design ${n}`, { ...defaultDesign(kind), name: `Design ${n}` })); })}><Plus />{t("New")}</Button>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => guard(async () => onChanged(await duplicateDesign(item.id)))}><Copy />{t("Duplicate")}</Button>
                {!item.isDefault && <Button size="sm" variant="outline" disabled={pending || item.id.startsWith("legacy-")} onClick={() => guard(async () => { await makeDefault(item.id); toast.success(t("This design is now used for printing")); })}><Check />{t("Use for printing")}</Button>}
                <Button size="sm" variant="danger-ghost" disabled={pending} onClick={() => { if (window.confirm(t("Delete the design \"{name}\"?", { name: item.name }))) void guard(async () => { await deleteDesign(item.id); onChanged(null); }); }}><Trash2 />{t("Delete")}</Button>
              </div>
            )}
          </CardContent>
        </Card>
        {canEdit && (
          <Card>
            <CardHeader title={t("Add")} description={t("Click, or drag onto the page.")} />
            <CardContent className="grid grid-cols-2 gap-1.5">
              {palette.filter((p) => p.show).map((p) => (
                <Button key={p.type} variant="outline" size="sm" draggable onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, JSON.stringify({ type: p.type })); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => addFromPalette(p.type)} className="justify-start">{p.icon}{p.label}</Button>
              ))}
            </CardContent>
          </Card>
        )}
        {canEdit && (
          <Card>
            <CardHeader title={t("Fields")} description={t("Drag a field onto the page to print its value.")} />
            <CardContent className="flex flex-wrap gap-1">
              {fieldsOf(kind).map((f) => (
                <button key={f} type="button" draggable onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, JSON.stringify({ field: f })); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => onDrop({ field: f }, { x: 5, y: 5 + (design.elements.length % 8) * 4 })} className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-2xs hover:bg-accent" aria-label={t("Add field {name}", { name: f })}>{`{${f}}`}</button>
              ))}
            </CardContent>
          </Card>
        )}
        {canEdit && formats.length > 0 && (
          <Card>
            <CardHeader title={t("Barcode formats")} />
            <CardContent className="flex flex-col gap-1">
              {formats.map((f) => (
                <button key={f.id} type="button" draggable onDragStart={(e) => { e.dataTransfer.setData(DND_TYPE, JSON.stringify({ format: f.id })); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => onDrop({ format: f.id }, { x: 5, y: 5 })} className="rounded border border-border bg-surface px-2 py-1 text-left text-xs hover:bg-accent">{f.name}</button>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Centre: the page */}
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface p-1.5" role="toolbar" aria-label={t("Editor tools")}>
          <Button size="icon-sm" variant="outline" aria-label={t("Undo")} title="Ctrl+Z" onClick={ed.undo} disabled={!ed.canUndo || !canEdit}><Undo2 /></Button>
          <Button size="icon-sm" variant="outline" aria-label={t("Redo")} title="Ctrl+Shift+Z" onClick={ed.redo} disabled={!ed.canRedo || !canEdit}><Redo2 /></Button>
          <span className="mx-1 h-5 w-px bg-border" />
          <Button size="icon-sm" variant="outline" aria-label={t("Zoom out")} onClick={() => setZoom(Math.max(1, z / 1.25))}><ZoomOut /></Button>
          <span className="w-20 text-center text-xs tabular-nums" aria-live="polite">{Math.round(z * 10) / 10}px/mm</span>
          <Button size="icon-sm" variant="outline" aria-label={t("Zoom in")} onClick={() => setZoom(Math.min(14, z * 1.25))}><ZoomIn /></Button>
          <Button size="icon-sm" variant="outline" aria-label={t("Fit to screen")} onClick={fit}><Maximize /></Button>
          <span className="mx-1 h-5 w-px bg-border" />
          <Grid3x3 className="size-4 text-muted-foreground" aria-hidden />
          <select className="h-7 rounded-md border border-input bg-surface px-1 text-xs" aria-label={t("Grid")} value={grid} onChange={(e) => setGrid(Number(e.target.value))}>{GRIDS.map((g) => <option key={g} value={g}>{g === 0 ? t("No grid") : `${g} mm`}</option>)}</select>
          <Button size="sm" variant={snapOn ? "subtle" : "outline"} aria-pressed={snapOn} onClick={() => setSnapOn(!snapOn)}><Magnet />{t("Snap")}</Button>
          {doc && (
            <>
              <span className="mx-1 h-5 w-px bg-border" />
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={longOrder} onChange={(e) => setLongOrder(e.target.checked)} />{t("Test with a long order")}</label>
              {pages > 1 && (
                <span className="flex items-center gap-1 text-xs">
                  <Button size="icon-sm" variant="outline" aria-label={t("Previous page")} disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</Button>
                  {t("Page {p} of {n}", { p: page, n: pages })}
                  <Button size="icon-sm" variant="outline" aria-label={t("Next page")} disabled={page >= pages} onClick={() => setPage(page + 1)}>›</Button>
                </span>
              )}
            </>
          )}
          <span className="flex-1" />
          {!doc && <Button size="sm" variant="outline" onClick={downloadZpl} disabled={pending || issues.length > 0}><Download />ZPL</Button>}
          <Button size="sm" variant="outline" onClick={testPrint} disabled={pending || issues.length > 0}>{doc ? <FileText /> : <Printer />}{doc ? t("Print preview") : t("Test label")}</Button>
          {canEdit && <Button size="sm" onClick={save} disabled={pending || !ed.dirty || issues.length > 0}><Save />{t("Save")}{ed.dirty ? " •" : ""}</Button>}
        </div>
        <div ref={box} className="overflow-auto rounded-md border border-border bg-muted/40 p-3" style={{ maxHeight: "calc(100vh - 14rem)" }} data-testid="design-scroll">
          <div className="inline-block">
            <div className="flex"><div className="w-5 shrink-0" /><Ruler length={design.page.w} zoom={z} /></div>
            <div className="flex">
              <Ruler length={design.page.h} zoom={z} vertical />
              <Canvas design={design} data={data} sel={sel} onSelect={ed.setSel} onChange={canEdit ? ed.set : () => undefined} zoom={z} grid={grid} snapOn={snapOn} page={page} onDrop={canEdit ? onDrop : undefined} />
            </div>
          </div>
        </div>
        <p className="text-2xs text-muted-foreground">{t("Arrow keys nudge (Shift ×10). Ctrl+Z undo, Ctrl+D duplicate, Ctrl+C / V copy and paste, Delete removes. Hold Alt while dragging to skip snapping.")}</p>
      </div>

      {/* Right: properties */}
      <Card>
        <CardHeader title={t("Properties")} />
        <CardContent>
          {canEdit ? <Inspector ed={ed} formats={formats} onSaveFormat={saveFormat} /> : <p className="text-sm text-muted-foreground">{t("Only an Admin can change designs.")}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
