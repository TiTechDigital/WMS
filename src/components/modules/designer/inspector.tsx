"use client";
import * as React from "react";
import { toast } from "sonner";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, ArrowDownToLine, ArrowUpToLine, Copy, EyeOff, Lock, LockOpen, MoveDown, MoveUp, RotateCcw, RotateCw, Trash2, Plus, StretchHorizontal, StretchVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/form-field";
import { DOC_SIZES, LABEL_SIZES, LIMITS, ROW_FIELDS, SYMBOLOGIES, SYMBOLOGY_LABEL, fieldsOf, is2D, resizePage, validateBarcodeData, designIssues, fill, withGlobals, SAMPLE_FIELDS, isDocKind, type BarcodeEl, type BarcodeFormat, type Design, type DesignElement, type ImageEl, type Symbology, type TableEl, type TextEl } from "@/lib/design";
import type { Editor } from "./use-editor";
import { t } from "@/lib/i18n";

const sel = "h-8 w-full rounded-md border border-input bg-surface px-2 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";
const Num = ({ label, value, onChange, step = 0.5, min, max, id }: { label: string; value: number; onChange: (n: number) => void; step?: number; min?: number; max?: number; id?: string }) => (
  <Field label={label}><Input type="number" aria-label={id ?? label} value={Number.isFinite(value) ? Math.round(value * 100) / 100 : ""} step={step} min={min} max={max} onChange={(e) => { const n = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(n)) onChange(n); }} /></Field>
);
const Row = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-2 gap-2">{children}</div>;
const IconBtn = ({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) => (
  <Button variant="outline" size="icon-sm" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</Button>
);

/** Reads an image file, shrinks it to a size a label can hold and returns it as a png. */
export async function readImage(file: File, maxPx = 600): Promise<string> {
  const url = await new Promise<string>((ok, err) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => err(new Error(t("The image could not be read."))); r.readAsDataURL(file); });
  const img = new Image();
  await new Promise<void>((ok, err) => { img.onload = () => ok(); img.onerror = () => err(new Error(t("The image could not be read."))); img.src = url; });
  const f = Math.min(1, maxPx / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * f)); c.height = Math.max(1, Math.round(img.height * f));
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  const out = c.toDataURL("image/png");
  if (out.length > LIMITS.imageBytes * 1.4) throw new Error(t("The image is too large. Use a simpler or smaller picture."));
  return out;
}

export function Inspector({ ed, formats, onSaveFormat }: { ed: Editor; formats: { id: string; name: string; format: BarcodeFormat }[]; onSaveFormat: (b: BarcodeEl) => void }) {
  const { design, sel: ids, actions } = ed;
  const els = design.elements.filter((e) => ids.includes(e.id));
  if (els.length === 0) return <PageInspector ed={ed} />;
  if (els.length > 1) return <MultiInspector ed={ed} els={els} />;
  return <ElementInspector ed={ed} el={els[0]} formats={formats} onSaveFormat={onSaveFormat} key={els[0].id} />;
  void actions;
}

function ArrangeBar({ ed, ids }: { ed: Editor; ids: string[] }) {
  const a = ed.actions;
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={t("Arrange")}>
      <IconBtn label={t("Bring to front")} onClick={() => a.order(ids, "front")}><ArrowUpToLine /></IconBtn>
      <IconBtn label={t("Bring forward")} onClick={() => a.order(ids, "forward")}><MoveUp /></IconBtn>
      <IconBtn label={t("Send backward")} onClick={() => a.order(ids, "backward")}><MoveDown /></IconBtn>
      <IconBtn label={t("Send to back")} onClick={() => a.order(ids, "back")}><ArrowDownToLine /></IconBtn>
      <IconBtn label={t("Rotate left")} onClick={() => a.rotate(ids, -90)}><RotateCcw /></IconBtn>
      <IconBtn label={t("Rotate right")} onClick={() => a.rotate(ids, 90)}><RotateCw /></IconBtn>
      <IconBtn label={t("Duplicate")} onClick={() => a.duplicate(ids)}><Copy /></IconBtn>
      <IconBtn label={t("Delete")} onClick={() => a.remove(ids)}><Trash2 /></IconBtn>
    </div>
  );
}

function MultiInspector({ ed, els }: { ed: Editor; els: DesignElement[] }) {
  const ids = els.map((e) => e.id), a = ed.actions;
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{t("{n} elements selected", { n: els.length })}</p>
      <div className="flex flex-wrap gap-1" role="group" aria-label={t("Align")}>
        <IconBtn label={t("Align left")} onClick={() => a.align(ids, "left")}><AlignStartVertical /></IconBtn>
        <IconBtn label={t("Align centre horizontally")} onClick={() => a.align(ids, "hcenter")}><AlignCenterVertical /></IconBtn>
        <IconBtn label={t("Align right")} onClick={() => a.align(ids, "right")}><AlignEndVertical /></IconBtn>
        <IconBtn label={t("Align top")} onClick={() => a.align(ids, "top")}><AlignStartHorizontal /></IconBtn>
        <IconBtn label={t("Align centre vertically")} onClick={() => a.align(ids, "vcenter")}><AlignCenterHorizontal /></IconBtn>
        <IconBtn label={t("Align bottom")} onClick={() => a.align(ids, "bottom")}><AlignEndHorizontal /></IconBtn>
        <IconBtn label={t("Distribute horizontally")} onClick={() => a.distribute(ids, "h")} disabled={els.length < 3}><StretchHorizontal /></IconBtn>
        <IconBtn label={t("Distribute vertically")} onClick={() => a.distribute(ids, "v")} disabled={els.length < 3}><StretchVertical /></IconBtn>
      </div>
      <ArrangeBar ed={ed} ids={ids} />
      <p className="text-2xs text-muted-foreground">{t("Drag to move them together. Shift-click adds or removes an element from the selection.")}</p>
    </div>
  );
}

function PageInspector({ ed }: { ed: Editor }) {
  const d = ed.design, doc = isDocKind(d.kind), sizes = doc ? DOC_SIZES : LABEL_SIZES;
  const issues = designIssues(d);
  const [scale, setScale] = React.useState(true);
  const lim = doc ? LIMITS.doc : LIMITS.label;
  const setSize = (w: number, h: number) => ed.actions.page(resizePage(d, Math.min(lim.max, Math.max(lim.min, w)), Math.min(lim.max, Math.max(lim.min, h)), scale), "page-size");
  const preset = sizes.find((s) => Math.abs(s.w - d.page.w) < 0.1 && Math.abs(s.h - d.page.h) < 0.1)?.name ?? "";
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{doc ? t("Document") : t("Label")}</p>
      <Field label={t("Name")}><Input value={d.name} maxLength={80} onChange={(e) => ed.actions.page({ ...d, name: e.target.value }, "name")} /></Field>
      <Field label={t("Size")}>
        <select className={sel} aria-label={t("Size")} value={preset} onChange={(e) => { const s = sizes.find((x) => x.name === e.target.value); if (s) setSize(s.w, s.h); }}>
          <option value="">{t("Custom")}</option>
          {sizes.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
        </select>
      </Field>
      <Row><Num label={t("Width (mm)")} value={d.page.w} onChange={(n) => setSize(n, d.page.h)} step={1} /><Num label={t("Height (mm)")} value={d.page.h} onChange={(n) => setSize(d.page.w, n)} step={1} /></Row>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={scale} onChange={(e) => setScale(e.target.checked)} />{t("Scale the layout with the size")}</label>
      {!doc && (
        <Field label={t("Printer resolution")}>
          <select className={sel} aria-label={t("Printer resolution")} value={d.dpi ?? 203} onChange={(e) => ed.actions.page({ ...d, dpi: Number(e.target.value) as 203 | 300 | 600 })}>
            <option value={203}>203 dpi (8 dots/mm)</option><option value={300}>300 dpi (12 dots/mm)</option><option value={600}>600 dpi (24 dots/mm)</option>
          </select>
        </Field>
      )}
      {doc && <Num label={t("Margin for continued pages (mm)")} value={d.margin ?? 10} onChange={(n) => ed.actions.page({ ...d, margin: Math.max(0, Math.min(50, n)) }, "margin")} step={1} />}
      {issues.length > 0 ? (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft p-2 text-xs text-danger-text">
          <p className="font-medium">{t("Fix before saving")}</p>
          <ul className="mt-1 list-disc pl-4">{issues.slice(0, 6).map((i, n) => <li key={n}>{i.id ? `${i.id}: ` : ""}{i.message}</li>)}</ul>
        </div>
      ) : <p className="text-xs text-success-text">{t("The design is valid.")}</p>}
      <p className="text-2xs text-muted-foreground">{t("Select an element to edit it. Drag fields and elements from the left onto the page.")}</p>
    </div>
  );
}

function FieldMenu({ kind, onPick, label }: { kind: Design["kind"]; onPick: (f: string) => void; label: string }) {
  return (
    <select className={sel} aria-label={label} value="" onChange={(e) => { if (e.target.value) onPick(e.target.value); }}>
      <option value="">{label}</option>
      {fieldsOf(kind).map((f) => <option key={f} value={f}>{`{${f}}`}</option>)}
    </select>
  );
}

function ElementInspector({ ed, el, formats, onSaveFormat }: { ed: Editor; el: DesignElement; formats: { id: string; name: string; format: BarcodeFormat }[]; onSaveFormat: (b: BarcodeEl) => void }) {
  const a = ed.actions, d = ed.design, id = [el.id], doc = isDocKind(d.kind);
  const p = (patch: Partial<DesignElement>, key?: string) => a.patch(id, patch, key ? `${key}:${el.id}` : undefined);
  const box = el.type !== "rfid" ? el : null;
  const sampleFill = { ...withGlobals(SAMPLE_FIELDS[d.kind]) };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium capitalize">{t(el.type)} <span className="font-mono text-2xs text-muted-foreground">{el.id}</span></p>
        <div className="flex gap-1">
          <IconBtn label={el.locked ? t("Unlock") : t("Lock")} onClick={() => p({ locked: !el.locked })}>{el.locked ? <Lock /> : <LockOpen />}</IconBtn>
          <IconBtn label={el.hidden ? t("Show") : t("Hide")} onClick={() => p({ hidden: !el.hidden })}><EyeOff /></IconBtn>
        </div>
      </div>
      <ArrangeBar ed={ed} ids={id} />
      {box && (
        <>
          <Row><Num label={t("X (mm)")} value={box.x} onChange={(n) => p({ x: n }, "x")} /><Num label={t("Y (mm)")} value={box.y} onChange={(n) => p({ y: n }, "y")} /></Row>
          <Row><Num label={t("Width (mm)")} value={box.w} min={1} onChange={(n) => p({ w: Math.max(1, n) } as Partial<DesignElement>, "w")} /><Num label={t("Height (mm)")} value={box.h} min={1} onChange={(n) => p({ h: Math.max(1, n) } as Partial<DesignElement>, "h")} /></Row>
        </>
      )}
      {doc && (
        <Field label={t("Appears on")}>
          <select className={sel} aria-label={t("Appears on")} value={el.pages ?? "all"} onChange={(e) => p({ pages: e.target.value as DesignElement["pages"] })}>
            <option value="all">{t("Every page")}</option><option value="first">{t("First page only")}</option><option value="notFirst">{t("Continued pages only")}</option><option value="last">{t("Last page only")}</option>
          </select>
        </Field>
      )}
      {el.type === "text" && <TextProps ed={ed} el={el} p={p} />}
      {el.type === "barcode" && <BarcodeProps ed={ed} el={el} p={p} formats={formats} onSaveFormat={onSaveFormat} sample={sampleFill} />}
      {el.type === "box" && (
        <>
          <Num label={t("Line thickness (mm)")} value={el.thickness} min={0} step={0.1} onChange={(n) => p({ thickness: Math.max(0, n) }, "th")} />
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!el.fill} onChange={(e) => p({ fill: e.target.checked })} />{t("Solid black (a rule or a block)")}</label>
        </>
      )}
      {el.type === "image" && <ImageProps el={el} p={p} />}
      {el.type === "table" && <TableProps el={el} p={p} kind={d.kind as "packing_slip" | "delivery_note"} />}
      {el.type === "rfid" && (
        <>
          <Field label={t("GTIN-14")}><Input value={el.gtin} onChange={(e) => p({ gtin: e.target.value }, "gtin")} /></Field>
          <Field label={t("Serial number")}><Input value={el.serial} onChange={(e) => p({ serial: e.target.value }, "serial")} /></Field>
          <Num label={t("Company prefix digits")} value={el.prefixDigits} step={1} min={6} max={12} onChange={(n) => p({ prefixDigits: Math.round(n) }, "pfx")} />
          <p className="text-2xs text-muted-foreground">{t("Writes an SGTIN-96 tag when the label prints. It does not show on the page.")}</p>
        </>
      )}
    </div>
  );
}

function TextProps({ ed, el, p }: { ed: Editor; el: TextEl; p: (patch: Partial<DesignElement>, key?: string) => void }) {
  return (
    <>
      <Field label={t("Text")} hint={t("Use {fields} to fill it from the thing being printed.")}>
        <textarea className="min-h-16 w-full rounded-md border border-input bg-surface p-2 text-[13px]" aria-label={t("Text")} value={el.text} maxLength={LIMITS.textLen} onChange={(e) => p({ text: e.target.value }, "text")} />
      </Field>
      <FieldMenu kind={ed.design.kind} label={t("Insert a field")} onPick={(f) => p({ text: `${el.text}{${f}}` })} />
      <Row>
        <Num label={t("Size (mm)")} value={el.size} min={1} step={0.5} onChange={(n) => p({ size: Math.max(1, n) }, "size")} />
        <Field label={t("Align")}>
          <select className={sel} aria-label={t("Align")} value={el.align ?? "left"} onChange={(e) => p({ align: e.target.value as TextEl["align"] })}><option value="left">{t("Left")}</option><option value="center">{t("Centre")}</option><option value="right">{t("Right")}</option></select>
        </Field>
      </Row>
      <Field label={t("Font (on screen and paper)")}>
        <select className={sel} aria-label={t("Font")} value={el.font ?? "sans"} onChange={(e) => p({ font: e.target.value as TextEl["font"] })}><option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Mono</option></select>
      </Field>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!el.bold} onChange={(e) => p({ bold: e.target.checked })} />{t("Bold")}</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!el.italic} onChange={(e) => p({ italic: e.target.checked })} />{t("Italic")}</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!el.wrap} onChange={(e) => p({ wrap: e.target.checked })} />{t("Wrap lines")}</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!el.invert} onChange={(e) => p({ invert: e.target.checked })} />{t("White on black")}</label>
      </div>
    </>
  );
}

function BarcodeProps({ ed, el, p, formats, onSaveFormat, sample }: { ed: Editor; el: BarcodeEl; p: (patch: Partial<DesignElement>, key?: string) => void; formats: { id: string; name: string; format: BarcodeFormat }[]; onSaveFormat: (b: BarcodeEl) => void; sample: Record<string, string | number | undefined> }) {
  const filled = fill(el.data, sample);
  const bad = validateBarcodeData(el.symbology, filled);
  return (
    <>
      {formats.length > 0 && (
        <Field label={t("Barcode format")}>
          <select className={sel} aria-label={t("Barcode format")} value="" onChange={(e) => { const f = formats.find((x) => x.id === e.target.value)?.format; if (f) p({ symbology: f.symbology as Symbology, data: f.data, readable: f.readable, ec: f.ec }); }}>
            <option value="">{t("Apply a saved format…")}</option>
            {formats.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </Field>
      )}
      <Field label={t("Type")}>
        <select className={sel} aria-label={t("Barcode type")} value={el.symbology} onChange={(e) => p({ symbology: e.target.value as Symbology })}>
          {SYMBOLOGIES.map((s) => <option key={s} value={s}>{SYMBOLOGY_LABEL[s]}</option>)}
        </select>
      </Field>
      <Field label={t("Data")} error={bad ?? undefined} hint={el.symbology === "gs1-128" ? t("Write it as (AI)value, for example (00){id}") : undefined}>
        <Input aria-label={t("Barcode data")} value={el.data} maxLength={LIMITS.dataLen} onChange={(e) => p({ data: e.target.value }, "data")} />
      </Field>
      <FieldMenu kind={ed.design.kind} label={t("Insert a field")} onPick={(f) => p({ data: `${el.data}{${f}}` })} />
      {!is2D(el.symbology) && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!el.readable} onChange={(e) => p({ readable: e.target.checked })} />{t("Print the characters under the bars")}</label>}
      {el.symbology === "qr" && (
        <Field label={t("Error correction")}>
          <select className={sel} aria-label={t("Error correction")} value={el.ec ?? "M"} onChange={(e) => p({ ec: e.target.value as BarcodeEl["ec"] })}><option value="L">L (7%)</option><option value="M">M (15%)</option><option value="Q">Q (25%)</option><option value="H">H (30%)</option></select>
        </Field>
      )}
      <Button variant="outline" size="sm" onClick={() => onSaveFormat(el)} disabled={!!bad}>{t("Save as barcode format")}</Button>
      <p className="text-2xs text-muted-foreground">{t("The preview shows the real bars. They print on whole printer dots, so the code can be slightly narrower than its box.")}</p>
    </>
  );
}

function ImageProps({ el, p }: { el: ImageEl; p: (patch: Partial<DesignElement>, key?: string) => void }) {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" aria-label={t("Choose an image")} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; try { p({ src: await readImage(f) }); } catch (err) { toast.error((err as Error).message); } }} />
      <Button variant="outline" size="sm" onClick={() => input.current?.click()}>{el.src ? t("Replace the image") : t("Choose an image")}</Button>
      <Num label={t("Black and white threshold (0–255)")} value={el.threshold ?? 128} step={5} min={0} max={255} onChange={(n) => p({ threshold: Math.max(0, Math.min(255, Math.round(n))) }, "thr")} />
      <p className="text-2xs text-muted-foreground">{t("Label printers print black or white. Anything darker than the threshold prints black. Keep logos simple.")}</p>
    </>
  );
}

function TableProps({ el, p, kind }: { el: TableEl; p: (patch: Partial<DesignElement>, key?: string) => void; kind: "packing_slip" | "delivery_note" }) {
  const cols = el.columns, fields = ROW_FIELDS[kind];
  const setCol = (i: number, patch: Partial<TableEl["columns"][number]>, key?: string) => p({ columns: cols.map((c, j) => (j === i ? { ...c, ...patch } : c)) }, key);
  return (
    <>
      <Row><Num label={t("Row height (mm)")} value={el.rowH} min={2} step={0.5} onChange={(n) => p({ rowH: Math.max(2, n) }, "rowh")} /><Num label={t("Text size (mm)")} value={el.size} min={1} step={0.2} onChange={(n) => p({ size: Math.max(1, n) }, "tsize")} /></Row>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={el.header !== false} onChange={(e) => p({ header: e.target.checked })} />{t("Header row")}</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!el.grid} onChange={(e) => p({ grid: e.target.checked })} />{t("Grid lines")}</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!el.zebra} onChange={(e) => p({ zebra: e.target.checked })} />{t("Striped rows")}</label>
      </div>
      <p className="text-xs font-medium">{t("Columns")}</p>
      <ul className="space-y-2">
        {cols.map((c, i) => (
          <li key={i} className="space-y-1 rounded-md border border-border p-2">
            <div className="grid grid-cols-[1fr_auto] gap-1">
              <Input aria-label={t("Column {n} title", { n: i + 1 })} value={c.header} onChange={(e) => setCol(i, { header: e.target.value }, `h${i}`)} />
              <Button variant="danger-ghost" size="icon-sm" aria-label={t("Remove column {n}", { n: i + 1 })} disabled={cols.length <= 1} onClick={() => p({ columns: cols.filter((_, j) => j !== i) })}><Trash2 /></Button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              <select className={sel} aria-label={t("Column {n} field", { n: i + 1 })} value={c.field} onChange={(e) => setCol(i, { field: e.target.value })}>{fields.map((f) => <option key={f} value={f}>{f}</option>)}</select>
              <Input type="number" aria-label={t("Column {n} width", { n: i + 1 })} value={c.w} min={1} onChange={(e) => { const n = Number(e.target.value); if (n > 0) setCol(i, { w: n }, `w${i}`); }} />
              <select className={sel} aria-label={t("Column {n} align", { n: i + 1 })} value={c.align ?? "left"} onChange={(e) => setCol(i, { align: e.target.value as "left" | "center" | "right" })}><option value="left">{t("Left")}</option><option value="center">{t("Centre")}</option><option value="right">{t("Right")}</option></select>
            </div>
          </li>
        ))}
      </ul>
      <Button variant="outline" size="sm" disabled={cols.length >= LIMITS.columns} onClick={() => p({ columns: [...cols, { header: fields[0], field: fields[0], w: 20 }] })}><Plus />{t("Add a column")}</Button>
      <p className="text-2xs text-muted-foreground">{t("Long orders continue on more pages: the header repeats and the table ends at the same height.")}</p>
    </>
  );
}
