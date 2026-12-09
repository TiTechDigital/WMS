"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms, nowIso, CURRENT_USER } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { REFERENCE_NOW } from "@/lib/constants";
import { formatDateTime, formatNumber } from "@/lib/format";
import { proposeWaves, replenishmentNeeds, slottingSuggestions, type ReplenSuggestion, type SlotSuggestion } from "@/lib/domain/planning";
import type { StockTransfer } from "@/types";
import { OptimiserPanel } from "./optimiser-panel";
import { SlottingPanel } from "./slotting-panel";
import { API_MODE } from "@/lib/api-mode";
import { t, t as tr, tx } from "@/lib/i18n";

const mkTransfer = (warehouseId: StockTransfer["warehouseId"], type: StockTransfer["type"], s: { productId: string; sku: string; productName: string; from: string; to: string; quantity: number }, reason: string): StockTransfer => ({
  id: `TR-${Math.floor(20000 + Math.random() * 79999)}`, warehouseId, type, fromLocation: s.from, toLocation: s.to,
  lines: [{ productId: s.productId, sku: s.sku, productName: s.productName, quantity: s.quantity }], status: "requested", requestedBy: CURRENT_USER.name, createdAt: nowIso(), reason,
});

export function PlanningView() {
  const { warehouse, orders, transfers, inventory, locations, rules, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const allowed = can("plan.release");
  const [tab, setTab] = React.useState("waves");

  const waves = React.useMemo(() => proposeWaves(orders, rules.wave, REFERENCE_NOW), [orders, rules.wave]);
  const openRepl = transfers.filter((t) => t.status !== "completed" && t.status !== "cancelled");
  const needs = React.useMemo(
    () => replenishmentNeeds(inventory, locations, rules.replenishment, REFERENCE_NOW, warehouse.id).filter((n) => !openRepl.some((t) => t.toLocation === n.to && t.lines.some((l) => l.productId === n.productId))),
    [inventory, locations, rules.replenishment, warehouse.id, openRepl]
  );
  const slots = React.useMemo(() => slottingSuggestions(orders, inventory, locations, warehouse.id).filter((s) => !openRepl.some((t) => t.fromLocation === s.from && t.toLocation === s.to)), [orders, inventory, locations, warehouse.id, openRepl]);
  const backorders = orders.filter((o) => o.backorder?.length);

  const release = (w: (typeof waves)[number]) =>
    confirm({
      title: t("Release {label}?", { label: w.label }),
      description: t("{length} orders ({v1} units) are allocated against stock and pick tasks are created. Orders without sellable stock are held with a backorder.", { length: w.orderIds.length, v1: formatNumber(w.units) }),
      items: w.orderIds,
      confirmLabel: t("Release {length} orders", { length: w.orderIds.length }),
      onConfirm: () => {
        let held = 0;
        w.orderIds.forEach((id) => { if (actions.advanceOrder(id) === "on_hold") held++; });
        toast.success(tr("{label} released", { label: w.label }), { description: (held ? tr("{n} allocated, {held} held for stock", { n: w.orderIds.length - held, held }) : tr("{n} allocated", { n: w.orderIds.length })) });
      },
    });

  const createRepl = (n: ReplenSuggestion) => { actions.createTransfer(mkTransfer(warehouse.id, "replenishment", n, `Replenish ${n.to} (${n.fillPct}% full)`)); toast.success(tr("Replenishment requested for {sku}", { sku: n.sku })); };
  const createSlot = (s: SlotSuggestion) => { actions.createTransfer(mkTransfer(warehouse.id, "internal", { ...s, quantity: s.units }, s.reason)); toast.success(tr("Move requested for {sku}", { sku: s.sku })); };

  return (
    <div className="space-y-4">
      <PageHeader title={tr("Planning")} description={tr("Waves, replenishment, slotting and backorders, driven by your warehouse rules · {name}", { name: warehouse.name })} />
      <Kpis items={[["Wave proposals", waves.length], ["Waves at cut-off risk", waves.filter((w) => w.atRisk).length], ["Pick faces to replenish", needs.length], ["Backordered orders", backorders.length]]} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="waves">{tr("Waves")}</TabsTrigger>
          <TabsTrigger value="replen">{tr("Replenishment")}</TabsTrigger>
          <TabsTrigger value="slotting">{tr("Slotting")}</TabsTrigger>
          <TabsTrigger value="optimiser">{tr("Optimiser")}</TabsTrigger>
          <TabsTrigger value="backorders">{tr("Backorders")}</TabsTrigger>
        </TabsList>

        <TabsContent value="waves" className="mt-4">
          {waves.length === 0 ? <EmptyState title={tr("No orders waiting")} description={tr("New orders appear here, grouped by your wave rule.")} /> : (
            <MiniTable caption={tr("Proposed waves")} head={["Wave", { label: "Orders", right: true }, { label: "Units", right: true }, "Ship by", "Risk", ""]}>
              {waves.map((w) => (
                <tr key={w.key}>
                  <td className="px-3 py-2 font-medium">{tx(w.label)}</td>
                  <td className="px-3 py-2 text-right tabular">{w.orderIds.length}</td>
                  <td className="px-3 py-2 text-right tabular">{formatNumber(w.units)}</td>
                  <td className="px-3 py-2 text-muted-foreground">{formatDateTime(w.earliestShipBy)}</td>
                  <td className="px-3 py-2">{w.atRisk ? <Badge tone="danger">{tr("Cut-off risk")}</Badge> : <Badge tone="success">{tr("On track")}</Badge>}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" disabled={!allowed} onClick={() => release(w)} aria-label={tr("Release wave {label}", { label: w.label })}>{tr("Release wave")}</Button></td>
                </tr>
              ))}
            </MiniTable>
          )}
        </TabsContent>

        <TabsContent value="replen" className="mt-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-[13px] text-muted-foreground">{tr("Pick faces below")} {rules.replenishment.triggerPct}{tr("% are topped up to")} {rules.replenishment.targetPct}{tr("% from reserve (earliest expiry first).")}</p>
            <Button size="sm" variant="secondary" disabled={!allowed || needs.length === 0} onClick={() => { needs.forEach(createRepl); }}>{tr("Request all (")}{needs.length})</Button>
          </div>
          {needs.length === 0 ? <EmptyState title={tr("Pick faces are stocked")} description={tr("Nothing is below the replenishment trigger.")} /> : (
            <MiniTable caption={tr("Replenishment suggestions")} head={["Product", "Pick face", { label: "Fill", right: true }, "From reserve", { label: "Units", right: true }, ""]}>
              {needs.map((n) => (
                <tr key={n.to + n.productId}>
                  <td className="px-3 py-2"><div className="max-w-[220px] truncate">{n.productName}</div><div className="font-mono text-2xs text-muted-foreground">{n.sku}</div></td>
                  <td className="px-3 py-2 font-mono text-xs">{n.to}</td>
                  <td className="px-3 py-2 text-right tabular">{n.fillPct}%</td>
                  <td className="px-3 py-2 font-mono text-xs">{n.from} <span className="text-muted-foreground">· {n.fromLot}</span></td>
                  <td className="px-3 py-2 text-right tabular font-medium">{n.quantity}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" disabled={!allowed} onClick={() => createRepl(n)} aria-label={tr("Request replenishment for {sku} at {to}", { sku: n.sku, to: n.to })}>{tr("Request")}</Button></td>
                </tr>
              ))}
            </MiniTable>
          )}
        </TabsContent>

        <TabsContent value="slotting" className="mt-4">
          {API_MODE ? <SlottingPanel /> : slots.length === 0 ? <EmptyState title={tr("Slotting looks right")} description={tr("No fast movers are stuck in reserve and no slow movers hold a pick face.")} /> : (
            <MiniTable caption={tr("Slotting suggestions")} head={["Action", "Product", "From", "To", "Why", ""]}>
              {slots.map((s) => (
                <tr key={s.to}>
                  <td className="px-3 py-2"><Badge tone={s.kind === "promote" ? "primary" : "neutral"}>{s.kind === "promote" ? tr("Give pick face") : tr("Move to reserve")}</Badge></td>
                  <td className="px-3 py-2"><div className="max-w-[200px] truncate">{s.productName}</div><div className="font-mono text-2xs text-muted-foreground">{s.sku}</div></td>
                  <td className="px-3 py-2 font-mono text-xs">{s.from}</td>
                  <td className="px-3 py-2 font-mono text-xs">{s.to}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{tx(s.reason)}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" disabled={!allowed} onClick={() => createSlot(s)} aria-label={tr("Create move for {sku} to {to}", { sku: s.sku, to: s.to })}>{tr("Create move")}</Button></td>
                </tr>
              ))}
            </MiniTable>
          )}
        </TabsContent>

        <TabsContent value="optimiser" className="mt-4"><OptimiserPanel /></TabsContent>

        <TabsContent value="backorders" className="mt-4">
          {backorders.length === 0 ? <EmptyState title={tr("No backorders")} description={tr("Orders that could not be fully allocated appear here.")} /> : (
            <MiniTable caption={tr("Backordered orders")} head={["Order", "Customer", "Status", "Short", ""]}>
              {backorders.map((o) => (
                <tr key={o.id}>
                  <td className="px-3 py-2 font-mono text-xs font-medium">{o.id}</td>
                  <td className="px-3 py-2">{o.customerName}</td>
                  <td className="px-3 py-2">{o.status === "on_hold" ? <Badge tone="danger">{tr("On hold")}</Badge> : <Badge tone="warning">{tr("Partially allocated")}</Badge>}</td>
                  <td className="px-3 py-2 text-xs">{o.backorder!.map((b) => `${b.sku} × ${b.quantity}`).join(", ")}</td>
                  <td className="px-3 py-2 text-right">
                    {o.status === "on_hold" ? (
                      <Button size="sm" variant="secondary" disabled={!allowed} onClick={() => { actions.advanceOrder(o.id); toast.success(tr("{id} returned to the queue", { id: o.id }), { description: tr("Allocate it again once stock is available.") }); }}>{tr("Return to queue")}</Button>
                    ) : (
                      <Button size="sm" variant="secondary" disabled={!allowed} onClick={() => { const id = actions.createBackorderOrder(o.id); if (id) toast.success(tr("{id} created", { id: id }), { description: tr("The allocated part ships now; this order waits for stock.") }); }}>{tr("Split backorder")}</Button>
                    )}
                  </td>
                </tr>
              ))}
            </MiniTable>
          )}
        </TabsContent>
      </Tabs>
      {dialog}
    </div>
  );
}
