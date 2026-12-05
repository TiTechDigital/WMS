"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { REFERENCE_NOW } from "@/lib/constants";
import { formatCurrency } from "@/lib/format";
import { invoiceCsv } from "@/lib/domain/billing";
import type { Invoice, RateCard } from "@/types";
import { t as tr, tx } from "@/lib/i18n";
import { API_MODE } from "@/lib/api-mode";
import { ClientsCard } from "./clients-card";

const TONE: Record<Invoice["status"], BadgeTone> = { issued: "primary", paid: "success", void: "neutral" };
const day = (d: Date) => d.toISOString().slice(0, 10);
const FIELDS: [keyof RateCard, string][] = [["perPickLine", "Per order line"], ["perUnit", "Per unit"], ["perCarton", "Per carton"], ["freightMarkupPct", "Freight markup %"], ["taxPct", "Tax %"], ["minimumCharge", "Minimum invoice"], ...(API_MODE ? ([["storagePerPalletDay", "Storage per pallet per day"], ["storagePerUnitDay", "Storage per unit per day"]] as [keyof RateCard, string][]) : [])];

export function BillingView() {
  const { customers, invoices, rateCard, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("billing.manage");
  const [customerId, setCustomerId] = React.useState("");
  const [from, setFrom] = React.useState(day(new Date(REFERENCE_NOW.getTime() - 30 * 86400000)));
  const [to, setTo] = React.useState(day(REFERENCE_NOW));
  const [card, setCard] = React.useState<Record<keyof RateCard, string>>(() => Object.fromEntries(FIELDS.map(([k]) => [k, String(rateCard[k] ?? 0)])) as Record<keyof RateCard, string>);
  const [cardErrors, setCardErrors] = React.useState<string[]>([]);
  const [msg, setMsg] = React.useState("");

  const generate = (e: React.FormEvent) => {
    e.preventDefault();
    const r = actions.generateInvoice(customerId, from, to) as Invoice | string | undefined;
    if (typeof r === "string") setMsg(r);
    else if (r) { setMsg(""); toast.success(tr("{id} issued", { id: r.id }), { description: `${r.customerName} · ${formatCurrency(r.total, true)}` }); }
  };
  const saveCard = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = actions.setRateCard(Object.fromEntries(FIELDS.map(([k]) => [k, Number(card[k])])) as unknown as RateCard) as string[] | undefined;
    setCardErrors(errs ?? []);
    if (errs && errs.length === 0) toast.success(tr("Rate card saved"));
  };
  const download = (i: Invoice) => {
    const url = URL.createObjectURL(new Blob([invoiceCsv(i)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${i.id}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const live = invoices.filter((i) => i.status !== "void");

  return (
    <div className="space-y-4">
      <PageHeader title={tr("Billing")} description={tr("Activity-based invoicing for customers from shipped orders")} />
      <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{API_MODE ? tr("Charges cover picks, units, cartons, freight pass-through and storage (pallet-days and unit-days from the daily stock snapshots, for products the client owns).") : tr("Charges cover picks, units, cartons and freight pass-through. Storage billing needs the server, where stock has owners and daily snapshots.")}</p>
      <Kpis items={[["Invoices", live.length], ["Outstanding", formatCurrency(live.filter((i) => i.status === "issued").reduce((t, i) => t + i.total, 0), true)], ["Paid", formatCurrency(live.filter((i) => i.status === "paid").reduce((t, i) => t + i.total, 0), true)], ["Customers", customers.length]]} />
      <div className="grid gap-3 lg:grid-cols-2">
        <form onSubmit={generate} aria-label={tr("Generate invoice")} className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold">{tr("Generate invoice")}</h2>
          <label className="block text-xs">{tr("Customer")}
            <select required value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="mt-1 block h-9 w-full rounded-md border bg-surface px-2 text-sm">
              <option value="">{tr("Select…")}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <div className="flex gap-3">
            <label className="text-xs">{tr("From")}<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" /></label>
            <label className="text-xs">{tr("To")}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" /></label>
          </div>
          <Button type="submit" disabled={!allowed} title={allowed ? undefined : tr("Needs the Manager role")}>{tr("Generate invoice")}</Button>
          {msg && <p role="alert" className="text-sm text-danger-text">{msg}</p>}
        </form>
        <form onSubmit={saveCard} aria-label={tr("Rate card")} className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold">{tr("Rate card")}</h2>
          <div className="grid grid-cols-2 gap-3">
            {FIELDS.map(([k, label]) => <label key={k} className="text-xs">{tx(label)}<Input inputMode="decimal" value={card[k]} onChange={(e) => setCard((c) => ({ ...c, [k]: e.target.value }))} className="mt-1" /></label>)}
          </div>
          <Button type="submit" variant="outline" disabled={!allowed}>{tr("Save rate card")}</Button>
          {cardErrors.length > 0 && <ul role="alert" className="text-sm text-danger-text">{cardErrors.map((e) => <li key={e}>{e}</li>)}</ul>}
        </form>
      </div>
      {API_MODE && allowed && <ClientsCard />}
      {invoices.length === 0 ? <EmptyState title={tr("No invoices yet")} description={tr("Generate one for a customer with shipped orders.")} /> : (
        <MiniTable caption={tr("Invoices")} head={["Invoice", "Customer", "Period", { label: "Orders", right: true }, { label: "Total", right: true }, "Status", { label: "Actions", right: true }]}>
          {invoices.map((i) => (
            <tr key={i.id}>
              <td className="px-3 py-2 font-mono">{i.id}</td>
              <td className="px-3 py-2">{i.customerName}</td>
              <td className="px-3 py-2 tabular">{i.from} → {i.to}</td>
              <td className="px-3 py-2 text-right tabular">{i.orderIds.length}</td>
              <td className="px-3 py-2 text-right tabular">{formatCurrency(i.total, true)}</td>
              <td className="px-3 py-2"><Badge tone={TONE[i.status]}>{i.status}</Badge></td>
              <td className="px-3 py-2 text-right">
                <span className="inline-flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => download(i)} aria-label={tr("Download CSV for {id}", { id: i.id })}>{tr("CSV")}</Button>
                  {i.status === "issued" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => actions.setInvoiceStatus(i.id, "paid")} aria-label={tr("Mark {id} paid", { id: i.id })}>{tr("Mark paid")}</Button>}
                  {i.status === "issued" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => actions.setInvoiceStatus(i.id, "void")} aria-label={tr("Void {id}", { id: i.id })}>{tr("Void")}</Button>}
                </span>
              </td>
            </tr>
          ))}
        </MiniTable>
      )}
    </div>
  );
}
