"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatDate, formatNumber } from "@/lib/format";
import { knownLots, recallCsv, traceLot } from "@/lib/domain/trace";
import { t as tr } from "@/lib/i18n";

export function TraceabilityView() {
  const { warehouse, inventory, inbound, orders, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const [lot, setLot] = React.useState("");
  const [submitted, setSubmitted] = React.useState("");
  const [reason, setReason] = React.useState("");
  const lots = React.useMemo(() => knownLots(inventory), [inventory]);
  const t = React.useMemo(() => (submitted ? traceLot(submitted, { inventory, inbound, orders }) : null), [submitted, inventory, inbound, orders]);
  const found = !!t && (t.received.length > 0 || t.onHand.length > 0 || t.dispatched.length > 0);
  const releasable = t ? t.onHand.filter((r) => r.hold !== "quarantine").length : 0;

  const csv = () => {
    if (!t) return;
    const url = URL.createObjectURL(new Blob([recallCsv(t)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = `recall-${t.lot}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const recall = () =>
    t && confirm({
      title: tr("Recall lot {lot}?", { lot: t.lot }),
      description: tr("{releasable} stock record{v1} ({v2} units) go on quarantine and cannot be allocated. Units already shipped are listed below for customer notices.", { releasable: releasable, v1: releasable === 1 ? "" : "s", v2: formatNumber(t.onHand.filter((r) => r.hold !== "quarantine").reduce((s, r) => s + r.quantity, 0)) }),
      confirmLabel: tr("Quarantine lot"),
      tone: "danger",
      onConfirm: () => { const n = actions.recallLot(t.lot, reason) as number; toast.warning(tr("{lot} recalled", { lot: t.lot }), { description: tr("{n} record{v1} quarantined", { n: n, v1: n === 1 ? "" : "s" }) }); },
    });

  return (
    <div className="space-y-4">
      <PageHeader title={tr("Lot Traceability")} description={tr("Where a lot came from, where it is, and who received it · {name}", { name: warehouse.name })} />
      <form onSubmit={(e) => { e.preventDefault(); setSubmitted(lot.trim()); }} aria-label={tr("Trace a lot")} className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
        <label className="text-xs">{tr("Lot number")}
          <Input list="known-lots" value={lot} onChange={(e) => setLot(e.target.value)} placeholder="e.g. L2630-1234" className="mt-1 w-56 font-mono" />
          <datalist id="known-lots">{lots.slice(0, 300).map((l) => <option key={l} value={l} />)}</datalist>
        </label>
        <Button type="submit" disabled={!lot.trim()}>{tr("Trace lot")}</Button>
      </form>
      {t && !found && <EmptyState title={tr("Lot not found")} description={tr("Nothing recorded for “{lot}”. Check the number on the label.", { lot: t.lot })} />}
      {t && found && (
        <>
          <Kpis items={[["Received", formatNumber(t.totals.received)], ["On hand", formatNumber(t.totals.onHand)], ["Shipped", formatNumber(t.totals.dispatched)], ["In process", formatNumber(t.totals.inProcess)]]} />
          <p className="text-sm text-muted-foreground">{tr("SKUs:")} {t.skus.join(", ")}</p>
          <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
            <label className="text-xs">{tr("Recall reason (optional)")}<Input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-72" /></label>
            <Button variant="outline" disabled={!can("stock.hold") || releasable === 0} onClick={recall} title={can("stock.hold") ? undefined : tr("Needs the Supervisor role")}>{tr("Recall this lot (")}{releasable})</Button>
            <Button variant="outline" onClick={csv} disabled={t.dispatched.length === 0}>{tr("Export affected orders (CSV)")}</Button>
          </div>
          <section aria-label={tr("Received")} className="space-y-2"><h2 className="text-sm font-semibold">{tr("Received")}</h2>
            {t.received.length === 0 ? <p className="text-sm text-muted-foreground">{tr("No receipt on file for this lot.")}</p> : (
              <MiniTable caption={tr("Receipts of this lot")} head={["ASN", "Supplier", "SKU", { label: "Qty", right: true }, "Date"]}>
                {t.received.map((r) => <tr key={r.asnId + r.sku}><td className="px-3 py-2 font-mono">{r.asnId}</td><td className="px-3 py-2">{r.supplier}</td><td className="px-3 py-2">{r.sku}</td><td className="px-3 py-2 text-right tabular">{r.quantity}</td><td className="px-3 py-2">{r.at ? formatDate(r.at) : "—"}</td></tr>)}
              </MiniTable>)}
          </section>
          <section aria-label={tr("On hand")} className="space-y-2"><h2 className="text-sm font-semibold">{tr("On hand")}</h2>
            {t.onHand.length === 0 ? <p className="text-sm text-muted-foreground">{tr("None in stock at this site.")}</p> : (
              <MiniTable caption={tr("Current stock of this lot")} head={["SKU", "Location", { label: "Qty", right: true }, "Status", "Expires"]}>
                {t.onHand.map((r) => <tr key={r.inventoryId}><td className="px-3 py-2">{r.sku}</td><td className="px-3 py-2">{r.locationCode}</td><td className="px-3 py-2 text-right tabular">{r.quantity}</td><td className="px-3 py-2">{r.hold ? <Badge tone="danger">{r.hold.replace("_", " ")}</Badge> : <Badge tone="success">{tr("available")}</Badge>}</td><td className="px-3 py-2">{r.expiresAt ? formatDate(r.expiresAt) : "—"}</td></tr>)}
              </MiniTable>)}
          </section>
          <section aria-label={tr("Shipped to")} className="space-y-2"><h2 className="text-sm font-semibold">{tr("Shipped to")}</h2>
            {t.dispatched.length === 0 ? <p className="text-sm text-muted-foreground">{tr("No orders carry this lot.")}</p> : (
              <MiniTable caption={tr("Orders that carry this lot")} head={["Order", "Customer", "SKU", { label: "Qty", right: true }, "Status"]}>
                {t.dispatched.map((x) => <tr key={x.orderId + x.sku}><td className="px-3 py-2 font-mono">{x.orderId}</td><td className="px-3 py-2">{x.customer}</td><td className="px-3 py-2">{x.sku}</td><td className="px-3 py-2 text-right tabular">{x.quantity}</td><td className="px-3 py-2">{x.status.replace(/_/g, " ")}</td></tr>)}
              </MiniTable>)}
          </section>
        </>
      )}
      {dialog}
    </div>
  );
}
