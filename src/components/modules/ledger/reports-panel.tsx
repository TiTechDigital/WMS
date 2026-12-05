"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MiniTable } from "@/components/shared/mini-table";
import { api, apiSession } from "@/lib/api-session";
import type { AsOfRow, MovementRow } from "@/lib/api-client";
import { useAuth } from "@/store/auth";
import { useWms } from "@/store/wms-store";
import { formatCurrency, formatNumber } from "@/lib/format";
import { t } from "@/lib/i18n";

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

/** Reports built from the permanent ledger and the daily snapshots: stock on any past day, value, movement summaries, export, reconciliation. */
export function ReportsPanel() {
  const { warehouse } = useWms();
  const { can } = useAuth();
  const siteId = apiSession.siteIds.get(warehouse.id);
  const [at, setAt] = React.useState(day(-1));
  const [q, setQ] = React.useState("");
  const [rows, setRows] = React.useState<AsOfRow[] | null>(null);
  const [next, setNext] = React.useState<string | null>(null);
  const [val, setVal] = React.useState<{ units: number; value: number; skus: number; positions: number; snapshotDay: string | null; note: string } | null>(null);
  const [from, setFrom] = React.useState(day(-30));
  const [to, setTo] = React.useState(day(0));
  const [by, setBy] = React.useState<"day" | "reason" | "product">("reason");
  const [mv, setMv] = React.useState<MovementRow[] | null>(null);
  const [rec, setRec] = React.useState<{ ok: boolean; mismatchCount: number; snapshots: { latestDay: string | null; days: number } } | null>(null);
  const fail = (e: unknown) => toast.error((e as Error).message);
  if (!siteId) return null;

  const stock = async (cursor?: string) => {
    try {
      const [s, v] = await Promise.all([api.stockAsOf(siteId, at, cursor, q.trim() || undefined), cursor ? Promise.resolve(val) : api.valuation(siteId, at)]);
      setRows(cursor ? [...(rows ?? []), ...s.rows] : s.rows); setNext(s.nextCursor); if (v) setVal(v as NonNullable<typeof val>);
    } catch (e) { fail(e); }
  };
  const movements = async () => { try { setMv((await api.movementsReport(siteId, from, to, by)).rows); } catch (e) { fail(e); } };
  const exportCsv = async () => {
    try {
      const text = await api.ledgerCsv(siteId, from, to);
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = `ledger-${from}-${to}.csv`; a.click(); URL.revokeObjectURL(url);
    } catch (e) { fail(e); }
  };
  const check = async () => { try { setRec(await api.reconcile()); } catch (e) { fail(e); } };
  const snap = async () => { try { const r = await api.takeSnapshots(); toast.success(t("{n} daily snapshots saved", { n: r.days })); await check(); } catch (e) { fail(e); } };

  return (
    <section aria-label={t("Reports")} data-testid="reports-panel" className="space-y-4 rounded-lg border bg-surface p-4 shadow-card">
      <div><h2 className="text-sm font-semibold">{t("Reports")}</h2><p className="text-xs text-muted-foreground">{t("Built from the permanent ledger, so they answer for any past day without touching live stock.")}</p></div>

      <div className="space-y-2">
        <h3 className="text-xs font-medium">{t("Stock on a past day")}</h3>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">{t("Day")}<Input type="date" value={at} onChange={(e) => setAt(e.target.value)} className="mt-1" /></label>
          <label className="text-xs">{t("SKU or product")}<Input value={q} onChange={(e) => setQ(e.target.value)} className="mt-1 w-48" /></label>
          <Button size="sm" onClick={() => stock()}>{t("Show stock")}</Button>
        </div>
        {val && <p data-testid="valuation" className="text-sm">{t("{units} units · {skus} products · {pos} positions · value {value}", { units: formatNumber(val.units), skus: val.skus, pos: val.positions, value: formatCurrency(val.value, true) })}</p>}
        {val?.note && <p className="text-xs text-muted-foreground">{val.note}</p>}
        {rows && (rows.length === 0 ? <p className="text-xs text-muted-foreground">{t("No stock on that day.")}</p> : (
          <MiniTable caption={t("Stock on a past day")} head={["SKU", "Product", "Location", "Lot", { label: "Units", right: true }, { label: "Value", right: true }]}>
            {rows.map((r) => <tr key={r.inventoryId}><td className="px-3 py-2 font-mono">{r.sku}</td><td className="px-3 py-2">{r.name}</td><td className="px-3 py-2">{r.locationCode}</td><td className="px-3 py-2 font-mono">{r.lot}</td><td className="px-3 py-2 text-right tabular">{r.total}</td><td className="px-3 py-2 text-right tabular">{formatCurrency(r.value, true)}</td></tr>)}
          </MiniTable>
        ))}
        {next && <Button size="sm" variant="outline" onClick={() => stock(next)}>{t("More")}</Button>}
      </div>

      <div className="space-y-2 border-t pt-3">
        <h3 className="text-xs font-medium">{t("Movements")}</h3>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">{t("From")}<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" /></label>
          <label className="text-xs">{t("To")}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" /></label>
          <label className="text-xs">{t("Group by")}
            <select value={by} onChange={(e) => setBy(e.target.value as typeof by)} className="mt-1 block h-9 rounded-md border bg-surface px-2 text-sm"><option value="reason">{t("Reason")}</option><option value="day">{t("Day")}</option><option value="product">{t("Product")}</option></select>
          </label>
          <Button size="sm" onClick={movements}>{t("Summarise")}</Button>
          <Button size="sm" variant="outline" onClick={exportCsv}>{t("Download ledger CSV")}</Button>
        </div>
        {mv && (mv.length === 0 ? <p className="text-xs text-muted-foreground">{t("No movements in that period.")}</p> : (
          <MiniTable caption={t("Movements")} head={["Group", { label: "In", right: true }, { label: "Out", right: true }, { label: "Net", right: true }, { label: "Entries", right: true }]}>
            {mv.map((r) => <tr key={r.key}><td className="px-3 py-2">{r.key}</td><td className="px-3 py-2 text-right tabular">{formatNumber(r.receipts)}</td><td className="px-3 py-2 text-right tabular">{formatNumber(r.issues)}</td><td className="px-3 py-2 text-right tabular">{formatNumber(r.net)}</td><td className="px-3 py-2 text-right tabular">{formatNumber(r.entries)}</td></tr>)}
          </MiniTable>
        ))}
      </div>

      <div className="space-y-2 border-t pt-3">
        <h3 className="text-xs font-medium">{t("Integrity")}</h3>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={check}>{t("Check ledger against stock")}</Button>
          {can("billing.manage") && <Button size="sm" variant="outline" onClick={snap}>{t("Take daily snapshots now")}</Button>}
          {rec && <p data-testid="reconcile" className="text-sm">{rec.ok ? t("Ledger and stock agree.") : t("{n} stock positions differ from the ledger.", { n: rec.mismatchCount })} <span className="text-muted-foreground">{rec.snapshots.latestDay ? t("Latest snapshot {day} · {n} days kept", { day: rec.snapshots.latestDay, n: rec.snapshots.days }) : t("No snapshots yet.")}</span></p>}
        </div>
      </div>
    </section>
  );
}
