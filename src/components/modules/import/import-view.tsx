"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PRODUCT_COLUMNS, validateProductCsv } from "@/lib/domain/csv";
import { t, tx } from "@/lib/i18n";

const TEMPLATE = `${PRODUCT_COLUMNS.join(",")}\nDEMO-001,Demo item,12345678,2.50,5.00,10,50,0.4\n`;
const MAX_BYTES = 2_000_000;

export function ImportView() {
  const { products, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("catalog.edit");
  const [text, setText] = React.useState("");
  const [name, setName] = React.useState("");
  const [fileError, setFileError] = React.useState("");

  const existing = React.useMemo(() => new Set(products.map((p) => p.sku.toUpperCase())), [products]);
  const result = React.useMemo(() => (text ? validateProductCsv(text, existing) : null), [text, existing]);
  const valid = result?.rows.filter((r) => r.action !== "invalid") ?? [];
  const bad = result?.rows.filter((r) => r.action === "invalid") ?? [];

  const onFile = async (f: File | undefined) => {
    setFileError("");
    if (!f) return;
    if (f.size > MAX_BYTES) { setFileError("File is larger than 2 MB."); return; }
    setName(f.name);
    setText(await f.text());
  };
  const apply = () => {
    const r = actions.importProducts(valid.map((v) => ({ sku: v.sku, values: v.values }))) as { created: number; updated: number } | undefined;
    if (r) { toast.success(t("Import applied"), { description: t("{created} created, {updated} updated", { created: r.created, updated: r.updated }) }); setText(""); setName(""); }
  };
  const template = () => {
    const url = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "products-template.csv"; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t("Bulk Import")} description={t("Create or update products from a CSV file, with a checked preview before anything changes")} />
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
        <label className="text-xs">{t("CSV file")}
          <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="mt-1 block text-sm" />
        </label>
        <Button variant="outline" onClick={template}>{t("Download template")}</Button>
        {name && <span className="text-xs text-muted-foreground">{t("Loaded")} {name}</span>}
        {fileError && <p role="alert" className="w-full text-sm text-danger-text">{fileError}</p>}
      </div>
      {result?.fatal && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-text">{result.fatal}</p>}
      {result && !result.fatal && (
        <>
          <Kpis items={[["Rows", result.rows.length], ["Will create", valid.filter((r) => r.action === "create").length], ["Will update", valid.filter((r) => r.action === "update").length], ["Invalid", bad.length]]} />
          <MiniTable caption={t("Import preview")} head={["Line", "SKU", "Action", "Problems"]}>
            {result.rows.slice(0, 200).map((r) => (
              <tr key={r.line}>
                <td className="px-3 py-2 tabular">{r.line}</td>
                <td className="px-3 py-2 font-mono">{r.sku || "—"}</td>
                <td className="px-3 py-2"><Badge tone={r.action === "invalid" ? "danger" : r.action === "create" ? "success" : "primary"}>{tx(r.action)}</Badge></td>
                <td className="px-3 py-2 text-muted-foreground">{r.errors.join(" ") || "—"}</td>
              </tr>
            ))}
          </MiniTable>
          <div className="flex items-center gap-3">
            <Button disabled={!allowed || valid.length === 0} onClick={apply} title={allowed ? undefined : t("Needs the Supervisor role")}>{t("Import")} {valid.length} {t("valid row")}{valid.length === 1 ? "" : "s"}</Button>
            {bad.length > 0 && <span className="text-xs text-muted-foreground">{bad.length} {t("invalid row")}{bad.length === 1 ? t(" is") : t("s are")} {t("skipped.")}</span>}
          </div>
        </>
      )}
    </div>
  );
}
