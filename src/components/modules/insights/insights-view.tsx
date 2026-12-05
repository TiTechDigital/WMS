"use client";

import * as React from "react";
import Link from "next/link";
import { useWms } from "@/store/wms-store";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { REFERENCE_NOW } from "@/lib/constants";
import { formatCurrency, formatNumber } from "@/lib/format";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { Button } from "@/components/ui/button";
import { DEFAULT_WIDGETS, WIDGETS, moveWidget, normalizeWidgets, type WidgetId } from "@/lib/domain/widgets";
import { evaluateAlerts, expiryBuckets, type Alert } from "@/lib/domain/alerts";
import { t as tr, tx } from "@/lib/i18n";

const TONE: Record<Alert["severity"], BadgeTone> = { critical: "danger", warning: "warning", info: "primary" };
const BUCKETS: [keyof ReturnType<typeof expiryBuckets>, string][] = [["expired", "Expired"], ["d30", "Within 30 days"], ["d90", "31–90 days"], ["d180", "91–180 days"], ["later", "Over 180 days"], ["none", "No expiry"]];

export function InsightsView() {
  const { warehouse, inventory, all, orders, rules, returns, inbound } = useWms();
  const alerts = React.useMemo(() => evaluateAlerts({ inventory, products: all.products, orders, rules: rules.alerts, now: REFERENCE_NOW, warehouseId: warehouse.id }), [inventory, all.products, orders, rules.alerts, warehouse.id]);
  const buckets = React.useMemo(() => expiryBuckets(inventory, all.products, REFERENCE_NOW, warehouse.id), [inventory, all.products, warehouse.id]);
  const total = Object.values(buckets).reduce((t, v) => t + v, 0);
  const shipped = orders.filter((o) => o.shippedAt);
  const cycleHrs = shipped.length ? shipped.reduce((t, o) => t + (new Date(o.shippedAt!).getTime() - new Date(o.createdAt).getTime()) / 3600000, 0) / shipped.length : 0;
  const received = inbound.filter((s) => s.arrivedAt && s.completedAt);
  const dockToStock = received.length ? received.reduce((t, s) => t + (new Date(s.completedAt!).getTime() - new Date(s.arrivedAt!).getTime()) / 3600000, 0) / received.length : 0;
  const [stored, setStored] = useLocalStorage<unknown>("wms.insights.widgets", DEFAULT_WIDGETS);
  const [editing, setEditing] = React.useState(false);
  const layout = normalizeWidgets(stored);
  const toggle = (id: WidgetId) => setStored(layout.includes(id) ? layout.filter((x) => x !== id) : [...layout, id]);
  const revenue = shipped.reduce((t, o) => t + o.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0), 0);

  return (
    <div className="space-y-4">
      <PageHeader title={tr("Insights & Alerts")} description={tr("Exceptions that need attention and operational KPIs · {name}. Thresholds come from Warehouse Rules.", { name: warehouse.name })} />
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>{editing ? tr("Done") : tr("Customize")}</Button>
      </div>
      {editing && (
        <section aria-label={tr("Customize widgets")} className="rounded-lg border bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold">{tr("Show and order widgets")}</h2>
          <ul className="mt-2 space-y-1.5">
            {[...layout, ...WIDGETS.map((w) => w.id).filter((id) => !layout.includes(id))].map((id) => {
              const w = WIDGETS.find((x) => x.id === id)!;
              const on = layout.includes(id);
              return (
                <li key={id} className="flex flex-wrap items-center gap-3 text-[13px]">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => toggle(id)} />{tx(w.label)}</label>
                  {on && <span className="inline-flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => setStored(moveWidget(layout, id, -1))} aria-label={tr("Move {label} up", { label: w.label })}>{tr("Up")}</Button>
                    <Button size="sm" variant="outline" onClick={() => setStored(moveWidget(layout, id, 1))} aria-label={tr("Move {label} down", { label: w.label })}>{tr("Down")}</Button>
                  </span>}
                </li>
              );
            })}
          </ul>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setStored(DEFAULT_WIDGETS)}>{tr("Reset to default")}</Button>
        </section>
      )}
      {layout.length === 0 && <p className="text-sm text-muted-foreground">{tr("No widgets selected. Use Customize to add some.")}</p>}
      {layout.map((id) => (
        <React.Fragment key={id}>
          {id === "alerts-kpis" && (
      <Kpis items={[["Critical alerts", alerts.filter((a) => a.severity === "critical").length], ["Warnings", alerts.filter((a) => a.severity === "warning").length], ["Order cycle time (h)", cycleHrs.toFixed(1)], ["Dock-to-stock (h)", dockToStock.toFixed(1)]]} />
          )}
          {id === "ops-kpis" && (
      <Kpis items={[["Shipped orders", formatNumber(shipped.length)], ["Shipped value", formatCurrency(revenue)], ["Open returns", returns.filter((r) => r.status !== "closed" && r.status !== "rejected").length], ["Stock value", formatCurrency(total)]]} />
          )}
          {id === "shelf-life" && (
      <section aria-label={tr("Stock value by shelf life")} className="space-y-2">
        <h2 className="text-sm font-semibold">{tr("Stock value by shelf life")}</h2>
        <MiniTable caption={tr("Stock value by time to expiry")} head={["Bucket", { label: "Value", right: true }, { label: "Share", right: true }]}>
          {BUCKETS.map(([k, label]) => (
            <tr key={k}>
              <td className="px-3 py-2">{tx(label)}</td>
              <td className="px-3 py-2 text-right tabular">{formatCurrency(buckets[k])}</td>
              <td className="px-3 py-2 text-right tabular">{total ? ((buckets[k] / total) * 100).toFixed(1) : "0.0"}%</td>
            </tr>
          ))}
        </MiniTable>
      </section>
          )}
          {id === "alerts" && (
      <section aria-label={tr("Alerts")} className="space-y-2">
        <h2 className="text-sm font-semibold">{tr("Alerts")}</h2>
        {alerts.length === 0 ? <EmptyState title={tr("All clear")} description={tr("Nothing exceeds your alert thresholds.")} /> : (
          <MiniTable caption={tr("Active alerts")} head={["Severity", "Alert", "Detail", ""]}>
            {alerts.slice(0, 100).map((a) => (
              <tr key={a.id}>
                <td className="px-3 py-2"><Badge tone={TONE[a.severity]}>{tx(a.severity)}</Badge></td>
                <td className="px-3 py-2">{tx(a.title)}</td>
                <td className="px-3 py-2 text-muted-foreground">{tx(a.detail)}</td>
                <td className="px-3 py-2 text-right"><Link href={a.href} className="text-primary-text underline underline-offset-2" aria-label={tr("Open {title}", { title: a.title })}>{tr("Open")}</Link></td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}
