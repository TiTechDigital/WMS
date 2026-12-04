import type { InventoryRecord, Order, Product, WmsRules } from "@/types";
import { daysToExpiry, isExpired } from "./expiry";

export type AlertKind = "expired" | "expiring" | "low_stock" | "cutoff_risk" | "backorder";
export interface Alert { id: string; kind: AlertKind; severity: "critical" | "warning" | "info"; title: string; detail: string; href: string }

const ACTIVE = new Set(["new", "allocated", "picking", "packing", "ready_to_ship", "on_hold"]);

export function evaluateAlerts(a: { inventory: InventoryRecord[]; products: Product[]; orders: Order[]; rules: WmsRules["alerts"]; now: Date; warehouseId: string }): Alert[] {
  const out: Alert[] = [];
  const inv = a.inventory.filter((r) => r.warehouseId === a.warehouseId && r.total > 0);
  for (const r of inv) {
    if (isExpired(r, a.now)) out.push({ id: `exp-${r.id}`, kind: "expired", severity: "critical", title: `${r.sku} expired`, detail: `Lot ${r.lot} at ${r.locationCode} · ${r.total} units${r.hold === "expired" ? " (held)" : " (not yet quarantined)"}`, href: "/lpns" });
    else {
      const d = daysToExpiry(r, a.now);
      if (d !== null && d <= a.rules.expiryDays) out.push({ id: `exs-${r.id}`, kind: "expiring", severity: d <= 7 ? "critical" : "warning", title: `${r.sku} expires in ${d} day${d === 1 ? "" : "s"}`, detail: `Lot ${r.lot} at ${r.locationCode} · ${r.total} units`, href: "/lpns" });
    }
  }
  const byProduct = new Map<string, number>();
  for (const r of inv) if (!r.hold) byProduct.set(r.productId, (byProduct.get(r.productId) ?? 0) + r.available);
  for (const p of a.products) {
    if (p.status !== "active") continue;
    const on = byProduct.get(p.id) ?? 0;
    const trigger = (p.minStock * a.rules.lowStockPct) / 100;
    if (inv.some((r) => r.productId === p.id) && on < trigger) out.push({ id: `low-${p.id}`, kind: "low_stock", severity: on === 0 ? "critical" : "warning", title: `${p.sku} low on stock`, detail: `${on} available vs minimum ${p.minStock}`, href: "/inventory" });
  }
  for (const o of a.orders) {
    if (o.warehouseId !== a.warehouseId || !ACTIVE.has(o.status)) continue;
    const mins = (new Date(o.requestedShipAt).getTime() - a.now.getTime()) / 60000;
    if (mins <= a.rules.cutoffRiskMin && o.status !== "ready_to_ship") out.push({ id: `cut-${o.id}`, kind: "cutoff_risk", severity: mins < 0 ? "critical" : "warning", title: `${o.id} ${mins < 0 ? "is past its ship time" : "is near its ship time"}`, detail: `Status ${o.status.replace("_", " ")} · due ${o.requestedShipAt.slice(11, 16)} UTC`, href: "/orders" });
    if (o.backorder?.length) out.push({ id: `bo-${o.id}`, kind: "backorder", severity: "warning", title: `${o.id} has backordered lines`, detail: o.backorder.map((b) => `${b.sku} × ${b.quantity}`).join(", "), href: "/planning" });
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
