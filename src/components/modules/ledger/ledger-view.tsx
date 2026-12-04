"use client";

import * as React from "react";
import { useWms } from "@/store/wms-store";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Input } from "@/components/ui/input";
import { formatDateTime, formatNumber } from "@/lib/format";
import { convertUnits } from "@/lib/domain/ledger";

type Unit = "EA" | "CS" | "PLT";

function Converter() {
  const { products } = useWms();
  const [productId, setProductId] = React.useState("");
  const [qty, setQty] = React.useState("1");
  const [from, setFrom] = React.useState<Unit>("CS");
  const [to, setTo] = React.useState<Unit>("EA");
  const [perPallet, setPerPallet] = React.useState("40");
  const p = products.find((x) => x.id === productId);
  const out = p ? convertUnits(Number(qty), from, to, p.unitsPerCase, Number(perPallet)) : null;
  const sel = "mt-1 block h-9 w-full max-w-full rounded-md border bg-surface px-2 text-sm";
  return (
    <section aria-label="Unit converter" className="space-y-2 rounded-lg border bg-surface p-4 shadow-card">
      <h2 className="text-sm font-semibold">Unit converter</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="w-full text-xs sm:w-64">Product
          <select value={productId} onChange={(e) => setProductId(e.target.value)} className={sel}>
            <option value="">Select…</option>
            {products.slice(0, 200).map((x) => <option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}
          </select>
        </label>
        <label className="text-xs">Quantity<Input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} className="mt-1 w-24" /></label>
        <label className="text-xs">From<select value={from} onChange={(e) => setFrom(e.target.value as Unit)} className={sel}><option>EA</option><option>CS</option><option>PLT</option></select></label>
        <label className="text-xs">To<select value={to} onChange={(e) => setTo(e.target.value as Unit)} className={sel}><option>EA</option><option>CS</option><option>PLT</option></select></label>
        <label className="text-xs">Cases per pallet<Input inputMode="numeric" value={perPallet} onChange={(e) => setPerPallet(e.target.value)} className="mt-1 w-24" /></label>
      </div>
      <p aria-live="polite" className="text-sm">{p ? (out === null ? "Enter valid numbers." : <><strong className="tabular">{qty} {from}</strong> = <strong className="tabular">{out} {to}</strong> <span className="text-muted-foreground">({p.unitsPerCase} units per case)</span></>) : "Choose a product to convert."}</p>
    </section>
  );
}

export function LedgerView() {
  const { warehouse, ledger } = useWms();
  const [q, setQ] = React.useState("");
  const [dir, setDir] = React.useState<"all" | "in" | "out">("all");
  const mine = ledger.filter((e) => e.warehouseId === warehouse.id);
  const rows = mine.filter((e) => (dir === "all" || (dir === "in" ? e.delta > 0 : e.delta < 0)) && (q === "" || `${e.sku} ${e.lot} ${e.locationCode} ${e.reason} ${e.ref}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="space-y-4">
      <PageHeader title="Stock Ledger" description={`Every change to on-hand stock this session, with its cause · ${warehouse.name}`} />
      <Kpis items={[["Movements", formatNumber(mine.length)], ["Units in", formatNumber(mine.filter((e) => e.delta > 0).reduce((t, e) => t + e.delta, 0))], ["Units out", formatNumber(-mine.filter((e) => e.delta < 0).reduce((t, e) => t + e.delta, 0))], ["Net", formatNumber(mine.reduce((t, e) => t + e.delta, 0))]]} />
      <div className="flex flex-wrap items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter SKU, lot, location, reason" aria-label="Filter ledger" className="max-w-xs" />
        <label className="text-xs">Direction
          <select value={dir} onChange={(e) => setDir(e.target.value as typeof dir)} className="ml-2 h-9 rounded-md border bg-surface px-2 text-sm">
            <option value="all">All</option><option value="in">In</option><option value="out">Out</option>
          </select>
        </label>
      </div>
      {rows.length === 0 ? <EmptyState title="No movements yet" description="Receive, pick, transfer, count or adjust stock and the change appears here." /> : (
        <MiniTable caption="Stock movements" head={["Entry", "When", "SKU", "Lot", "Location", { label: "Change", right: true }, { label: "Balance", right: true }, "Reason", "Ref", "By"]}>
          {rows.slice(0, 300).map((e) => (
            <tr key={e.id}>
              <td className="px-3 py-2 font-mono">{e.id}</td>
              <td className="px-3 py-2 tabular">{formatDateTime(e.timestamp)}</td>
              <td className="px-3 py-2">{e.sku}</td>
              <td className="px-3 py-2 font-mono">{e.lot}</td>
              <td className="px-3 py-2">{e.locationCode}</td>
              <td className="px-3 py-2 text-right tabular">{e.delta > 0 ? "+" : ""}{e.delta}</td>
              <td className="px-3 py-2 text-right tabular">{e.balance}</td>
              <td className="px-3 py-2">{e.reason}</td>
              <td className="px-3 py-2 font-mono">{e.ref}</td>
              <td className="px-3 py-2">{e.actor}</td>
            </tr>
          ))}
        </MiniTable>
      )}
      <Converter />
    </div>
  );
}
