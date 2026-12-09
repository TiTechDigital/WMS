"use client";
import * as React from "react";
import { toast } from "sonner";
import { Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/form-field";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { barcodeSvg, fill, is2D, SAMPLE_FIELDS, SYMBOLOGIES, SYMBOLOGY_LABEL, validateBarcodeData, withGlobals, type BarcodeFormat, type Symbology } from "@/lib/design";
import { createDesign, deleteDesign, duplicateDesign, saveDesign, useDesigns } from "@/lib/design-store";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";

const sel = "h-8 w-full rounded-md border border-input bg-surface px-2 text-[13px]";
const EXAMPLE: Record<string, string> = { code128: "{id}", "gs1-128": "(00){id}", code39: "{sku}", ean13: "590123412345", ean8: "1234567", upca: "03600029145", itf14: "{gtin14}", itf: "123456", qr: "https://example.com/{id}", datamatrix: "{id}", pdf417: "{id}" };

/** Reusable barcode settings, such as "Pallet SSCC", that a label designer applies with one choice. */
export function FormatsPanel() {
  const { designs } = useDesigns("barcode_format");
  const { can } = useAuth();
  const edit = can("settings.edit");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const cur = designs.find((d) => d.id === openId) ?? null;
  const [name, setName] = React.useState(""), [f, setF] = React.useState<BarcodeFormat>({ id: "", name: "", symbology: "code128", data: "", readable: true });
  React.useEffect(() => { if (cur) { setName(cur.name); setF(cur.design as BarcodeFormat); } }, [cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const sample = withGlobals({ ...SAMPLE_FIELDS.lpn, ...SAMPLE_FIELDS.item, sku: "AUT-12932" });
  const filled = fill(f.data, sample), bad = f.data ? validateBarcodeData(f.symbology, filled) : t("empty");
  const preview = React.useMemo(() => { if (bad) return ""; try { return barcodeSvg(f.symbology, filled, { readable: f.readable, ec: f.ec }); } catch { return ""; } }, [bad, f, filled]);
  const fail = (e: unknown) => toast.error((e as Error).message);
  const strip = (b: BarcodeFormat) => ({ symbology: b.symbology, data: b.data, readable: b.readable, ...(b.ec ? { ec: b.ec } : {}), ...(b.description ? { description: b.description } : {}) });

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <Card>
        <CardHeader title={t("Barcode formats")} description={t("Save a barcode setting once and apply it on any label.")} />
        <CardContent className="space-y-2">
          {designs.length === 0 && <p className="text-sm text-muted-foreground">{t("No formats yet.")}</p>}
          <ul className="space-y-1">
            {designs.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => setOpenId(d.id)} className={`w-full rounded-md border px-2 py-1.5 text-left text-sm ${d.id === openId ? "border-primary bg-primary/5" : "border-border hover:bg-accent"}`}>
                  <span className="font-medium">{d.name}</span>
                  <span className="block text-2xs text-muted-foreground">{SYMBOLOGY_LABEL[(d.design as BarcodeFormat).symbology]}</span>
                </button>
              </li>
            ))}
          </ul>
          {edit && <Button size="sm" onClick={async () => { try { const id = await createDesign("barcode_format", `Format ${designs.length + 1}`, { symbology: "code128", data: "{id}", readable: true } as never); setOpenId(id); } catch (e) { fail(e); } }}><Plus />{t("New format")}</Button>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader title={cur ? cur.name : t("Format")} />
        <CardContent className="space-y-3">
          {!cur ? <p className="text-sm text-muted-foreground">{t("Choose a format, or make a new one.")}</p> : (
            <>
              <Field label={t("Name")}><Input value={name} maxLength={80} disabled={!edit} onChange={(e) => setName(e.target.value)} aria-label={t("Format name")} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("Type")}>
                  <select className={sel} aria-label={t("Barcode type")} disabled={!edit} value={f.symbology} onChange={(e) => { const s = e.target.value as Symbology; setF({ ...f, symbology: s, data: EXAMPLE[s] ?? f.data }); }}>
                    {SYMBOLOGIES.map((s) => <option key={s} value={s}>{SYMBOLOGY_LABEL[s]}</option>)}
                  </select>
                </Field>
                <Field label={t("Data")} error={bad ?? undefined}><Input value={f.data} disabled={!edit} aria-label={t("Barcode data")} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
              </div>
              {!is2D(f.symbology) && <label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={!edit} checked={f.readable} onChange={(e) => setF({ ...f, readable: e.target.checked })} />{t("Print the characters under the bars")}</label>}
              <Field label={t("Note")}><Input value={f.description ?? ""} disabled={!edit} maxLength={200} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label={t("Note")} /></Field>
              <div className="flex min-h-24 items-center justify-center rounded-md border border-border bg-white p-4" data-testid="format-preview">
                {preview ? <div className="max-w-xs [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: preview }} /> : <p className="text-sm text-danger-text">{bad}</p>}
              </div>
              <p className="text-2xs text-muted-foreground">{t("Sample data: {data}", { data: filled })}</p>
              {edit && (
                <div className="flex gap-2">
                  <Button disabled={!!bad || !name.trim()} onClick={async () => { try { await saveDesign(cur.id, name.trim(), strip(f) as never); toast.success(t("Format saved")); } catch (e) { fail(e); } }}>{t("Save")}</Button>
                  <Button variant="outline" onClick={async () => { try { setOpenId(await duplicateDesign(cur.id)); } catch (e) { fail(e); } }}><Copy />{t("Duplicate")}</Button>
                  <Button variant="danger-ghost" onClick={async () => { try { await deleteDesign(cur.id); setOpenId(null); } catch (e) { fail(e); } }}><Trash2 />{t("Delete")}</Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
