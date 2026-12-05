"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus, Printer, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { useAuth } from "@/store/auth";
import { usePrint } from "@/hooks/use-print";
import { checkDigit } from "@/lib/gs1";
import { defaultTemplate, LABEL_FIELDS, LABEL_KINDS, MAX_ELEMENTS, renderSvg, renderZpl, SAMPLE, validateTemplate, type LabelElement, type LabelKind, type LabelTemplate } from "@/lib/label-template";
import { removeLabelTemplate, saveLabelTemplate, useLabelTemplates } from "@/lib/label-store";
import { t } from "@/lib/i18n";

const KIND_NAME: Record<LabelKind, () => string> = { location: () => t("Location label"), lpn: () => t("Pallet label"), receipt: () => t("Receipt pallet label"), item: () => t("Item label (with RFID)") };
const num = (v: string, d = 0) => (Number.isFinite(Number(v)) && v.trim() !== "" ? Number(v) : d);
/** A sample item with a valid GTIN, so the preview and test label can show a real tag. */
const sampleData = (k: LabelKind) => (k === "item" ? { ...SAMPLE.item, gtin14: "0061414112345" + checkDigit("0061414112345") } : SAMPLE[k]);

/** Design the labels this company prints. A design applies to every label of that kind, wherever it is printed. */
export function LabelDesigner() {
  const { can } = useAuth();
  const { templates } = useLabelTemplates();
  const print = usePrint();
  const [kind, setKind] = React.useState<LabelKind>("location");
  const saved = templates[kind];
  const [draft, setDraft] = React.useState<LabelTemplate>(() => saved ?? defaultTemplate(kind));
  React.useEffect(() => { setDraft(templates[kind] ?? defaultTemplate(kind)); }, [kind, templates]);
  if (!can("settings.edit")) return null;

  const problems = validateTemplate(draft);
  const data = sampleData(kind);
  const fields = LABEL_FIELDS[kind];
  const upd = (i: number, p: Partial<LabelElement>) => setDraft({ ...draft, elements: draft.elements.map((e, j) => (j === i ? ({ ...e, ...p } as LabelElement) : e)) });
  const add = (type: LabelElement["type"]) => {
    const base: Record<LabelElement["type"], LabelElement> = {
      text: { type: "text", x: 30, y: 30, size: 40, text: fields[0] ? `{${fields[0]}}` : "Text" },
      barcode: { type: "barcode", x: 30, y: 100, height: 120, text: fields[0] ? `{${fields[0]}}` : "123" },
      qr: { type: "qr", x: 30, y: 100, size: 4, text: fields[0] ? `{${fields[0]}}` : "123" },
      box: { type: "box", x: 30, y: 30, w: 200, h: 100, thickness: 3 },
      rfid: { type: "rfid", gtin: "{gtin14}", serial: "{serial}", prefixDigits: 7 },
    };
    setDraft({ ...draft, elements: [...draft.elements, base[type]] });
  };
  const preview = (() => { try { return renderSvg(draft, data); } catch { return ""; } })();
  const fail = (e: unknown) => toast.error((e as Error).message);

  return (
    <Card>
      <CardHeader title={t("Label designer")} description={t("Design the labels your company prints. A design is used wherever that kind of label is printed. The preview is approximate; print a test label to see the real one.")} />
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t("Label")}>
            <Select value={kind} onValueChange={(v) => setKind(v as LabelKind)}>
              <SelectTrigger aria-label={t("Label")}><SelectValue /></SelectTrigger>
              <SelectContent>{LABEL_KINDS.map((k) => <SelectItem key={k} value={k}>{KIND_NAME[k]()}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label={t("Design name")}><Input value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
          <Field label={t("Width (mm)")}><Input type="number" aria-label={t("Width (mm)")} value={Math.round(draft.widthDots / 8)} onChange={(e) => setDraft({ ...draft, widthDots: num(e.target.value, 100) * 8 })} /></Field>
          <Field label={t("Height (mm)")}><Input type="number" aria-label={t("Height (mm)")} value={Math.round(draft.heightDots / 8)} onChange={(e) => setDraft({ ...draft, heightDots: num(e.target.value, 50) * 8 })} /></Field>
        </div>
        <p className="text-xs text-muted-foreground">{saved ? t("This company uses its own design for these labels.") : t("Standard label: nothing saved yet. Change it and save to use your own.")} {t("Fields you can use")}: {fields.map((f) => `{${f}}`).join(" ")}</p>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            {draft.elements.map((e, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2 rounded-md border p-2 text-sm" data-testid="label-element">
                <span className="w-16 font-medium capitalize">{e.type === "rfid" ? "RFID" : e.type}</span>
                {e.type !== "rfid" && <><label className="w-16 text-xs">X<Input type="number" aria-label={`X ${i + 1}`} value={e.x} onChange={(ev) => upd(i, { x: num(ev.target.value) })} /></label>
                <label className="w-16 text-xs">Y<Input type="number" aria-label={`Y ${i + 1}`} value={e.y} onChange={(ev) => upd(i, { y: num(ev.target.value) })} /></label></>}
                {e.type === "text" && <label className="w-16 text-xs">{t("Size")}<Input type="number" aria-label={`${t("Size")} ${i + 1}`} value={e.size} onChange={(ev) => upd(i, { size: num(ev.target.value, 40) })} /></label>}
                {e.type === "barcode" && <label className="w-16 text-xs">{t("Height")}<Input type="number" aria-label={`${t("Height")} ${i + 1}`} value={e.height} onChange={(ev) => upd(i, { height: num(ev.target.value, 100) })} /></label>}
                {e.type === "qr" && <label className="w-16 text-xs">{t("Size")}<Input type="number" aria-label={`${t("Size")} ${i + 1}`} value={e.size} onChange={(ev) => upd(i, { size: num(ev.target.value, 4) })} /></label>}
                {e.type === "box" && <><label className="w-16 text-xs">{t("Width")}<Input type="number" aria-label={`${t("Width")} ${i + 1}`} value={e.w} onChange={(ev) => upd(i, { w: num(ev.target.value, 10) })} /></label><label className="w-16 text-xs">{t("Height")}<Input type="number" aria-label={`${t("Height")} ${i + 1}`} value={e.h} onChange={(ev) => upd(i, { h: num(ev.target.value, 10) })} /></label></>}
                {(e.type === "text" || e.type === "barcode" || e.type === "qr") && <label className="min-w-40 flex-1 text-xs">{t("Content")}<Input aria-label={`${t("Content")} ${i + 1}`} value={e.text} maxLength={200} className="font-mono" onChange={(ev) => upd(i, { text: ev.target.value })} /></label>}
                {e.type === "rfid" && <><label className="min-w-32 flex-1 text-xs">GTIN<Input value={e.gtin} className="font-mono" onChange={(ev) => upd(i, { gtin: ev.target.value })} aria-label={`GTIN ${i + 1}`} /></label><label className="min-w-32 flex-1 text-xs">{t("Serial")}<Input value={e.serial} className="font-mono" onChange={(ev) => upd(i, { serial: ev.target.value })} aria-label={`${t("Serial")} ${i + 1}`} /></label><label className="w-20 text-xs">{t("Prefix digits")}<Input type="number" value={e.prefixDigits} onChange={(ev) => upd(i, { prefixDigits: num(ev.target.value, 7) })} aria-label={`${t("Prefix digits")} ${i + 1}`} /></label></>}
                <Button size="icon" variant="ghost" aria-label={`${t("Remove")} ${i + 1}`} onClick={() => setDraft({ ...draft, elements: draft.elements.filter((_, j) => j !== i) })}><Trash2 /></Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              {(["text", "barcode", "qr", "box", "rfid"] as const).map((k) => <Button key={k} size="sm" variant="secondary" disabled={draft.elements.length >= MAX_ELEMENTS} onClick={() => add(k)}><Plus /> {k === "text" ? t("Text") : k === "barcode" ? t("Barcode") : k === "qr" ? "QR" : k === "box" ? t("Box") : "RFID"}</Button>)}
            </div>
          </div>
          <div>
            <div className="rounded-md border bg-white p-2" data-testid="label-preview" dangerouslySetInnerHTML={{ __html: preview }} />
            {problems.length > 0 && <ul role="alert" className="mt-2 list-disc pl-5 text-sm text-danger-text" data-testid="label-problems">{problems.slice(0, 4).map((p) => <li key={p}>{p}</li>)}</ul>}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button disabled={problems.length > 0} onClick={() => saveLabelTemplate(draft).then(() => toast.success(t("Label design saved"))).catch(fail)}>{t("Save design")}</Button>
          <Button variant="secondary" disabled={problems.length > 0} onClick={() => { try { void print(renderZpl(draft, data), `test-${kind}-label.zpl`); } catch (e) { fail(e); } }}><Printer /> {t("Print a test label")}</Button>
          <Button variant="ghost" disabled={!saved} onClick={() => removeLabelTemplate(kind).then(() => toast.success(t("Back to the standard label"))).catch(fail)}>{t("Use the standard label")}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
