"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { samplingPlan } from "@/lib/domain/quality";
import type { Inspection } from "@/types";
import { t, tx } from "@/lib/i18n";

function Record({ ins, disabled }: { ins: Inspection; disabled: boolean }) {
  const { actions } = useWms();
  const [defects, setDefects] = React.useState("0");
  const [critical, setCritical] = React.useState(false);
  const submit = () => {
    const err = actions.recordInspection(ins.id, Number(defects), critical) as string | null | undefined;
    if (err) toast.error(err);
    else toast.success(t("{id} recorded", { id: ins.id }));
  };
  return (
    <span className="inline-flex items-center gap-2">
      <label className="text-xs">{t("Defects")}<Input inputMode="numeric" value={defects} onChange={(e) => setDefects(e.target.value)} aria-label={t("Defects found in {id}", { id: ins.id })} className="ml-1 inline-block h-8 w-16" /></label>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} aria-label={t("Critical defect in {id}", { id: ins.id })} />{t("Critical")}</label>
      <Button size="sm" disabled={disabled} onClick={submit} aria-label={t("Record result for {id}", { id: ins.id })}>{t("Record")}</Button>
    </span>
  );
}

export function QualityView() {
  const { warehouse, inventory, inspections, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("qc.inspect");
  const [q, setQ] = React.useState("");
  const rows = inventory.filter((r) => r.total > 0 && !r.hold && (q === "" || `${r.sku} ${r.lot} ${r.locationCode}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 12);
  const open = (id: string, kind: Inspection["kind"]) => {
    const ins = actions.createInspection(id, kind) as Inspection | null | undefined;
    if (ins) toast.success(kind === "damage" ? t("Damage reported, stock quarantined") : t("{id} opened", { id: ins.id }));
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t("Quality")} description={t("Sampling inspections and damage exceptions · {name}", { name: warehouse.name })} />
      <Kpis items={[["Pending inspections", inspections.filter((i) => i.status === "pending").length], ["Passed", inspections.filter((i) => i.status === "passed").length], ["Failed", inspections.filter((i) => i.status === "failed").length], ["Records on hold", inventory.filter((r) => r.hold === "qc_hold" || r.hold === "damaged").length]]} />
      <section aria-label={t("Inspections")} className="space-y-2">
        <h2 className="text-sm font-semibold">{t("Inspections")}</h2>
        {inspections.length === 0 ? <EmptyState title={t("No inspections yet")} description={t("Open one from the stock list below.")} /> : (
          <MiniTable caption={t("Inspections")} head={["ID", "SKU / lot", "Sample", "Result", { label: "Action", right: true }]}>
            {inspections.map((i) => (
              <tr key={i.id}>
                <td className="px-3 py-2 font-mono">{i.id}{i.kind === "damage" && <Badge tone="danger" className="ml-2">{t("Damage")}</Badge>}</td>
                <td className="px-3 py-2">{i.sku} · {i.lot}</td>
                <td className="px-3 py-2 tabular">{i.sampleSize} {t("of")} {i.lotSize} {t("(accept ≤")} {i.acceptNumber})</td>
                <td className="px-3 py-2"><Badge tone={i.status === "passed" ? "success" : i.status === "failed" ? "danger" : "warning"}>{i.status}</Badge>{i.disposition && <span className="ml-2 text-xs text-muted-foreground">{tx(i.disposition)}</span>}</td>
                <td className="px-3 py-2 text-right">{i.status === "pending" ? <Record ins={i} disabled={!allowed} /> : <span className="text-xs text-muted-foreground">{t("{defects} defect{defects:|s}", { defects: i.defects })}{i.critical ? t(" (critical)") : ""}</span>}</td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>
      <section aria-label={t("Stock to inspect")} className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("Stock to inspect")}</h2>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter SKU, lot or location")} aria-label={t("Filter stock")} className="max-w-xs" />
        </div>
        <MiniTable caption={t("Stock available for inspection")} head={["SKU", "Lot", "Location", { label: "Qty", right: true }, "Sample plan", { label: "Actions", right: true }]}>
          {rows.map((r) => {
            const p = samplingPlan(r.total);
            return (
              <tr key={r.id}>
                <td className="px-3 py-2">{r.sku}</td>
                <td className="px-3 py-2 font-mono">{r.lot}</td>
                <td className="px-3 py-2">{r.locationCode}</td>
                <td className="px-3 py-2 text-right tabular">{r.total}</td>
                <td className="px-3 py-2 tabular">{p.sampleSize} {t("(accept ≤")} {p.acceptNumber})</td>
                <td className="px-3 py-2 text-right">
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant="outline" disabled={!allowed} onClick={() => open(r.id, "qc")} aria-label={t("Inspect {sku} lot {lot}", { sku: r.sku, lot: r.lot })}>{t("Inspect")}</Button>
                    <Button size="sm" variant="outline" disabled={!allowed} onClick={() => open(r.id, "damage")} aria-label={t("Report damage {sku} lot {lot}", { sku: r.sku, lot: r.lot })}>{t("Report damage")}</Button>
                  </span>
                </td>
              </tr>
            );
          })}
        </MiniTable>
      </section>
    </div>
  );
}
