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

function Record({ ins, disabled }: { ins: Inspection; disabled: boolean }) {
  const { actions } = useWms();
  const [defects, setDefects] = React.useState("0");
  const [critical, setCritical] = React.useState(false);
  const submit = () => {
    const err = actions.recordInspection(ins.id, Number(defects), critical) as string | null | undefined;
    if (err) toast.error(err);
    else toast.success(`${ins.id} recorded`);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <label className="text-xs">Defects<Input inputMode="numeric" value={defects} onChange={(e) => setDefects(e.target.value)} aria-label={`Defects found in ${ins.id}`} className="ml-1 inline-block h-8 w-16" /></label>
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} aria-label={`Critical defect in ${ins.id}`} />Critical</label>
      <Button size="sm" disabled={disabled} onClick={submit} aria-label={`Record result for ${ins.id}`}>Record</Button>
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
    if (ins) toast.success(kind === "damage" ? "Damage reported, stock quarantined" : `${ins.id} opened`);
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Quality" description={`Sampling inspections and damage exceptions · ${warehouse.name}`} />
      <Kpis items={[["Pending inspections", inspections.filter((i) => i.status === "pending").length], ["Passed", inspections.filter((i) => i.status === "passed").length], ["Failed", inspections.filter((i) => i.status === "failed").length], ["Records on hold", inventory.filter((r) => r.hold === "qc_hold" || r.hold === "damaged").length]]} />
      <section aria-label="Inspections" className="space-y-2">
        <h2 className="text-sm font-semibold">Inspections</h2>
        {inspections.length === 0 ? <EmptyState title="No inspections yet" description="Open one from the stock list below." /> : (
          <MiniTable caption="Inspections" head={["ID", "SKU / lot", "Sample", "Result", { label: "Action", right: true }]}>
            {inspections.map((i) => (
              <tr key={i.id}>
                <td className="px-3 py-2 font-mono">{i.id}{i.kind === "damage" && <Badge tone="danger" className="ml-2">Damage</Badge>}</td>
                <td className="px-3 py-2">{i.sku} · {i.lot}</td>
                <td className="px-3 py-2 tabular">{i.sampleSize} of {i.lotSize} (accept ≤ {i.acceptNumber})</td>
                <td className="px-3 py-2"><Badge tone={i.status === "passed" ? "success" : i.status === "failed" ? "danger" : "warning"}>{i.status}</Badge>{i.disposition && <span className="ml-2 text-xs text-muted-foreground">{i.disposition}</span>}</td>
                <td className="px-3 py-2 text-right">{i.status === "pending" ? <Record ins={i} disabled={!allowed} /> : <span className="text-xs text-muted-foreground">{i.defects} defect{i.defects === 1 ? "" : "s"}{i.critical ? " (critical)" : ""}</span>}</td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>
      <section aria-label="Stock to inspect" className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Stock to inspect</h2>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter SKU, lot or location" aria-label="Filter stock" className="max-w-xs" />
        </div>
        <MiniTable caption="Stock available for inspection" head={["SKU", "Lot", "Location", { label: "Qty", right: true }, "Sample plan", { label: "Actions", right: true }]}>
          {rows.map((r) => {
            const p = samplingPlan(r.total);
            return (
              <tr key={r.id}>
                <td className="px-3 py-2">{r.sku}</td>
                <td className="px-3 py-2 font-mono">{r.lot}</td>
                <td className="px-3 py-2">{r.locationCode}</td>
                <td className="px-3 py-2 text-right tabular">{r.total}</td>
                <td className="px-3 py-2 tabular">{p.sampleSize} (accept ≤ {p.acceptNumber})</td>
                <td className="px-3 py-2 text-right">
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant="outline" disabled={!allowed} onClick={() => open(r.id, "qc")} aria-label={`Inspect ${r.sku} lot ${r.lot}`}>Inspect</Button>
                    <Button size="sm" variant="outline" disabled={!allowed} onClick={() => open(r.id, "damage")} aria-label={`Report damage ${r.sku} lot ${r.lot}`}>Report damage</Button>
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
