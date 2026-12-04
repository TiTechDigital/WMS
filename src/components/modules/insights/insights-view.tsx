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
import { evaluateAlerts, expiryBuckets, type Alert } from "@/lib/domain/alerts";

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
  const revenue = shipped.reduce((t, o) => t + o.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0), 0);

  return (
    <div className="space-y-4">
      <PageHeader title="Insights & Alerts" description={`Exceptions that need attention and operational KPIs · ${warehouse.name}. Thresholds come from Warehouse Rules.`} />
      <Kpis items={[["Critical alerts", alerts.filter((a) => a.severity === "critical").length], ["Warnings", alerts.filter((a) => a.severity === "warning").length], ["Order cycle time (h)", cycleHrs.toFixed(1)], ["Dock-to-stock (h)", dockToStock.toFixed(1)]]} />
      <Kpis items={[["Shipped orders", formatNumber(shipped.length)], ["Shipped value", formatCurrency(revenue)], ["Open returns", returns.filter((r) => r.status !== "closed" && r.status !== "rejected").length], ["Stock value", formatCurrency(total)]]} />
      <section aria-label="Stock value by shelf life" className="space-y-2">
        <h2 className="text-sm font-semibold">Stock value by shelf life</h2>
        <MiniTable caption="Stock value by time to expiry" head={["Bucket", { label: "Value", right: true }, { label: "Share", right: true }]}>
          {BUCKETS.map(([k, label]) => (
            <tr key={k}>
              <td className="px-3 py-2">{label}</td>
              <td className="px-3 py-2 text-right tabular">{formatCurrency(buckets[k])}</td>
              <td className="px-3 py-2 text-right tabular">{total ? ((buckets[k] / total) * 100).toFixed(1) : "0.0"}%</td>
            </tr>
          ))}
        </MiniTable>
      </section>
      <section aria-label="Alerts" className="space-y-2">
        <h2 className="text-sm font-semibold">Alerts</h2>
        {alerts.length === 0 ? <EmptyState title="All clear" description="Nothing exceeds your alert thresholds." /> : (
          <MiniTable caption="Active alerts" head={["Severity", "Alert", "Detail", ""]}>
            {alerts.slice(0, 100).map((a) => (
              <tr key={a.id}>
                <td className="px-3 py-2"><Badge tone={TONE[a.severity]}>{a.severity}</Badge></td>
                <td className="px-3 py-2">{a.title}</td>
                <td className="px-3 py-2 text-muted-foreground">{a.detail}</td>
                <td className="px-3 py-2 text-right"><Link href={a.href} className="text-primary-text underline underline-offset-2" aria-label={`Open ${a.title}`}>Open</Link></td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>
    </div>
  );
}
