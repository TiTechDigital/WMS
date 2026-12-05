import { t as tr } from "@/lib/i18n";
import type { InventoryRecord, Order, Product, WmsRules } from "@/types";
import { daysToExpiry, isExpired } from "./expiry";

export type AlertKind = "expired" | "expiring" | "low_stock" | "cutoff_risk" | "backorder";
export interface Alert { id: string; kind: AlertKind; severity: "critical" | "warning" | "info"; title: string; detail: string; href: string }

const ACTIVE = new Set(["new", "allocated", "picking", "packing", "ready_to_ship", "on_hold"]);

export function evaluateAlerts(a: { inventory: InventoryRecord[]; products: Product[]; orders: Order[]; rules: WmsRules["alerts"]; now: Date; warehouseId: string }): Alert[] {
  const out: Alert[] = [];
  const inv = a.inventory.filter((r) => r.warehouseId === a.warehouseId && r.total > 0);
  for (const r of inv) {
    if (isExpired(r, a.now)) out.push({ id: `exp-${r.id}`, kind: "expired", severity: "critical", title: tr("{v0} expired", { v0: r.sku }), detail: tr("Lot {v0} at {v1} · {v2} units{v3}", { v0: r.lot, v1: r.locationCode, v2: r.total, v3: r.hold === "expired" ? tr(" (held)") : tr(" (not yet quarantined)") }), href: "/lpns" });
    else {
      const d = daysToExpiry(r, a.now);
      if (d !== null && d <= a.rules.expiryDays) out.push({ id: `exs-${r.id}`, kind: "expiring", severity: d <= 7 ? "critical" : "warning", title: tr("{v0} expires in {d} day{n1:|s}", { v0: r.sku, d, n1: d }), detail: tr("Lot {v0} at {v1} · {v2} units", { v0: r.lot, v1: r.locationCode, v2: r.total }), href: "/lpns" });
    }
  }
  const byProduct = new Map<string, number>();
  for (const r of inv) if (!r.hold) byProduct.set(r.productId, (byProduct.get(r.productId) ?? 0) + r.available);
  for (const p of a.products) {
    if (p.status !== "active") continue;
    const on = byProduct.get(p.id) ?? 0;
    const trigger = (p.minStock * a.rules.lowStockPct) / 100;
    if (inv.some((r) => r.productId === p.id) && on < trigger) out.push({ id: `low-${p.id}`, kind: "low_stock", severity: on === 0 ? "critical" : "warning", title: tr("{v0} low on stock", { v0: p.sku }), detail: tr("{on} available vs minimum {v0}", { on, v0: p.minStock }), href: "/inventory" });
  }
  for (const o of a.orders) {
    if (o.warehouseId !== a.warehouseId || !ACTIVE.has(o.status)) continue;
    const mins = (new Date(o.requestedShipAt).getTime() - a.now.getTime()) / 60000;
    if (mins <= a.rules.cutoffRiskMin && o.status !== "ready_to_ship") out.push({ id: `cut-${o.id}`, kind: "cutoff_risk", severity: mins < 0 ? "critical" : "warning", title: `${o.id} ${mins < 0 ? "is past its ship time" : "is near its ship time"}`, detail: tr("Status {v0} · due {v1} UTC", { v0: o.status.replace("_", " "), v1: o.requestedShipAt.slice(11, 16) }), href: "/orders" });
    if (o.backorder?.length) out.push({ id: `bo-${o.id}`, kind: "backorder", severity: "warning", title: tr("{v0} has backordered lines", { v0: o.id }), detail: o.backorder.map((b) => `${b.sku} × ${b.quantity}`).join(", "), href: "/planning" });
  }
  const rank = { critical: 0, warning: 1, info: 2 } as const;
  return out.sort((x, y) => rank[x.severity] - rank[y.severity] || x.id.localeCompare(y.id));
}

/** Stock value by age bucket of days until expiry (perishables) – plus dead stock with no movement. */
export function expiryBuckets(inv: InventoryRecord[], products: Product[], now: Date, warehouseId: string) {
  const cost = new Map(products.map((p) => [p.id, p.unitCost]));
  const buckets = { expired: 0, d30: 0, d90: 0, d180: 0, later: 0, none: 0 };
  for (const r of inv) {
    if (r.warehouseId !== warehouseId || r.total <= 0) continue;
    const v = r.total * (cost.get(r.productId) ?? 0);
    const d = daysToExpiry(r, now);
    if (d === null) buckets.none += v;
    else if (d < 0) buckets.expired += v;
    else if (d <= 30) buckets.d30 += v;
    else if (d <= 90) buckets.d90 += v;
    else if (d <= 180) buckets.d180 += v;
    else buckets.later += v;
  }
  return Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, Math.round(v)])) as typeof buckets;
}
