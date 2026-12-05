"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms, nowIso, CURRENT_USER } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { REFERENCE_NOW } from "@/lib/constants";
import { formatDateTime, formatNumber } from "@/lib/format";
import { demandFromWork, optimizeSlotting, optimizeWaves, planLabour, type SlotMove } from "@/lib/domain/optimize";
import { t as tr } from "@/lib/i18n";
import type { StockTransfer } from "@/types";

/** Waves that touch fewer aisles, slot moves that shorten walking, and the headcount the next hours need. Each is compared with the plain plan. */
export function OptimiserPanel() {
  const { warehouse, orders, inventory, locations, rules, pickTasks, employees, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("plan.release");
  const wave = React.useMemo(() => optimizeWaves(orders.filter((o) => o.warehouseId === warehouse.id), { maxOrders: rules.wave.maxOrders, cutoffBufferMin: rules.wave.cutoffBufferMin }, REFERENCE_NOW), [orders, warehouse.id, rules.wave]);
  const slot = React.useMemo(() => optimizeSlotting(orders, inventory, locations, warehouse.id, { maxMoves: 20 }), [orders, inventory, locations, warehouse.id]);
  const labour = React.useMemo(() => planLabour(demandFromWork(pickTasks.filter((x) => x.warehouseId === warehouse.id), orders.filter((o) => o.warehouseId === warehouse.id)), employees.filter((e) => e.warehouseId === warehouse.id), REFERENCE_NOW, 8), [pickTasks, orders, employees, warehouse.id]);

  const move = (m: SlotMove) => {
    const tr0: StockTransfer = { id: `TR-${Math.floor(20000 + Math.random() * 79999)}`, warehouseId: warehouse.id, type: "internal", fromLocation: m.from, toLocation: m.to, lines: [{ productId: m.productId, sku: m.sku, productName: m.sku, quantity: m.units }], status: "requested", requestedBy: CURRENT_USER.name, createdAt: nowIso(), reason: m.reason };
    actions.createTransfer(tr0);
    toast.success(tr("Move requested for {sku}", { sku: m.sku }));
  };
  const hourLabel = (iso: string) => formatDateTime(iso).split(",").pop()?.trim() ?? iso;

  return (
    <div className="space-y-6" data-testid="optimiser">
      <p className="text-[13px] text-muted-foreground">{tr("These plans are checked against the simple plan and only shown when they are better. Distances are estimated from location codes, not measured on the floor.")}</p>
      <Kpis items={[["Aisle visits (optimised)", wave.aisleVisits], ["Aisle visits (simple plan)", wave.baselineAisleVisits], ["Walking saved by slotting %", slot.savingPct], ["Hours short of staff", labour.shortfalls.length]]} />

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{tr("Waves by aisle")} <Badge tone={wave.method === "affinity" ? "success" : "neutral"}>{wave.method === "affinity" ? tr("Better than the simple plan") : tr("Simple plan is already best")}</Badge></h3>
        {wave.waves.length === 0 ? <EmptyState title={tr("No orders waiting")} description={tr("New orders appear here, grouped by your wave rule.")} /> : (
          <MiniTable caption={tr("Optimised waves")} head={["Wave", { label: "Orders", right: true }, { label: "Units", right: true }, { label: "Aisles", right: true }, "Ship by", "Risk"]}>
            {wave.waves.map((w) => (
              <tr key={w.key}>
                <td className="px-3 py-2 font-medium">{w.key}</td>
                <td className="px-3 py-2 text-right tabular">{w.orderIds.length}</td>
                <td className="px-3 py-2 text-right tabular">{formatNumber(w.units)}</td>
                <td className="px-3 py-2 text-right tabular">{w.aisles}</td>
                <td className="px-3 py-2 text-muted-foreground">{formatDateTime(w.earliestShipBy)}</td>
                <td className="px-3 py-2">{w.atRisk ? <Badge tone="danger">{tr("Cut-off risk")}</Badge> : <Badge tone="success">{tr("On track")}</Badge>}</td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{tr("Slotting for shorter walks")}</h3>
        {slot.moves.length === 0 ? <EmptyState title={tr("Slotting looks right")} description={tr("No exchange or promotion would shorten the walk.")} /> : (
          <MiniTable caption={tr("Slotting moves")} head={["Product", "From", "To", { label: "Units", right: true }, "Why", ""]}>
            {slot.moves.map((m, i) => (
              <tr key={`${m.inventoryId}-${i}`}>
                <td className="px-3 py-2 font-mono text-xs">{m.sku}</td>
                <td className="px-3 py-2 font-mono text-xs">{m.from}</td>
                <td className="px-3 py-2 font-mono text-xs">{m.to}</td>
                <td className="px-3 py-2 text-right tabular">{m.units}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{m.reason}</td>
                <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" disabled={!allowed} onClick={() => move(m)}>{tr("Create move")}</Button></td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{tr("People needed in the next hours")}</h3>
        {labour.shortfalls.length === 0 ? <EmptyState title={tr("Staffing covers the work")} description={tr("Rostered people cover the open work for the next hours.")} /> : (
          <MiniTable caption={tr("Staffing gaps")} head={["Role", "Hour", { label: "Needed", right: true }, { label: "Rostered", right: true }, { label: "Short by", right: true }]}>
            {labour.shortfalls.slice(0, 20).map((r) => (
              <tr key={r.role + r.hour}>
                <td className="px-3 py-2">{r.role}</td>
                <td className="px-3 py-2">{hourLabel(r.hour)}</td>
                <td className="px-3 py-2 text-right tabular">{r.needed}</td>
                <td className="px-3 py-2 text-right tabular">{r.available}</td>
                <td className="px-3 py-2 text-right tabular font-medium text-danger">{r.gap}</td>
              </tr>
            ))}
          </MiniTable>
        )}
      </section>
    </div>
  );
}
