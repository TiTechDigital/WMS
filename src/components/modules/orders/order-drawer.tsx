"use client";

import * as React from "react";
import { ArrowRight, Ban, ChevronDown, Copy, PauseCircle, Printer } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Stepper } from "@/components/shared/stage-flow";
import { StatusBadge } from "@/components/shared/status-badge";
import { DescriptionList, SectionTitle } from "@/components/shared/description-list";
import { useWms } from "@/store/wms-store";
import { ORDER_STATUS, PRIORITY } from "@/lib/status";
import { formatCurrency, formatDate, formatDateTime, formatNumber, formatRelative } from "@/lib/format";
import { ORDER_STAGES, type Priority } from "@/types";
import { ORDER_NEXT_ACTION, orderTotals } from "./order-shared";
import { cn } from "@/lib/utils";
import { OrderEditor } from "./order-editor";
import { useOrderDocument } from "@/hooks/use-order-document";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { t as tr, tx } from "@/lib/i18n";

export function OrderDrawer({ id, onOpenChange }: { id: string | null; onOpenChange: (v: boolean) => void }) {
  const { orders, customers, pickTasks, actions } = useWms();
  const o = orders.find((x) => x.id === id);
  const customer = customers.find((c) => c.id === o?.customerId);
  const task = pickTasks.find((t) => t.orderId === id);
  const { confirm, dialog } = useConfirm();
  const printDoc = useOrderDocument();

  const advance = () => {
    if (!o) return;
    const next = actions.advanceOrder(o.id);
    if (next) toast.success(`${o.id} → ${ORDER_STATUS[next].label}`);
  };

  return (
    <Sheet open={!!o} onOpenChange={onOpenChange}>
      <SheetContent width="xl">
        {o && (() => {
          const t = orderTotals(o);
          const closed = ["shipped", "delivered", "cancelled"].includes(o.status);
          const stepCurrent = o.status === "delivered" ? "__done" : o.status === "on_hold" || o.status === "cancelled" ? "new" : o.status;
          return (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="font-mono">{o.id}</SheetTitle>
                  <StatusBadge map={ORDER_STATUS} value={o.status} />
                  <Badge tone={PRIORITY[o.priority].tone}>{tx(PRIORITY[o.priority].label)} {tr("priority")}</Badge>
                  <Badge>{tx(o.channel)}</Badge>
                </div>
                <SheetDescription>
                  {o.customerName} {tr("· placed")} {formatDateTime(o.createdAt)} ({formatRelative(o.createdAt)})
                </SheetDescription>
                <Stepper className="mt-4" steps={ORDER_STAGES.map((k) => ({ key: k, label: ORDER_STATUS[k].label }))} current={stepCurrent} />
              </SheetHeader>
              <SheetBody className="space-y-6">
                <div className="grid grid-cols-4 gap-2">
                  {[
                    ["Units", formatNumber(t.qty)],
                    ["Picked", `${formatNumber(t.picked)}`],
                    ["Packed", `${formatNumber(t.packed)}`],
                    ["Order value", formatCurrency(t.value)],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-md border bg-subtle px-3 py-2">
                      <div className="text-2xs text-muted-foreground">{k}</div>
                      <div className="text-base font-semibold tabular">{v}</div>
                    </div>
                  ))}
                </div>
                <div className="grid gap-6 sm:grid-cols-2">
                  <div>
                    <SectionTitle>{tr("Ship to")}</SectionTitle>
                    <div className="text-[13px] leading-relaxed">
                      <div className="font-medium">{o.customerName}</div>
                      <div className="text-muted-foreground">{o.shippingAddress.line1}</div>
                      <div className="text-muted-foreground">
                        {o.shippingAddress.city}, {o.shippingAddress.state} {o.shippingAddress.postalCode}
                      </div>
                      {customer && <div className="mt-1 text-xs text-muted-foreground">{customer.contactName} · {customer.phone}</div>}
                    </div>
                  </div>
                  <div>
                    <SectionTitle>{tr("Shipping")}</SectionTitle>
                    <DescriptionList
                      items={[
                        ["Carrier", `${o.carrier} ${o.service}`],
                        ["Ship by", formatDateTime(o.requestedShipAt)],
                        ["Tracking", o.trackingNumber ? <span key="t" className="font-mono text-xs">{o.trackingNumber}</span> : "—"],
                        ["Weight / cartons", `${o.weightKg} kg · ${o.cartons}`],
                      ]}
                    />
                  </div>
                </div>
                {o.notes && <div className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-xs">{o.notes}</div>}
                {!!(o.reservations?.length || o.backorder?.length) && (
                  <div>
                    <SectionTitle>{tr("Allocation")}</SectionTitle>
                    {o.reservations?.length ? (
                      <ul className="divide-y rounded-md border text-[13px]" aria-label={tr("Reserved stock")}>
                        {o.reservations.map((r) => (
                          <li key={r.inventoryId + r.lot} className="flex items-center justify-between gap-3 px-3 py-2">
                            <span className="font-mono text-xs">{r.sku}</span>
                            <span className="font-mono text-xs text-muted-foreground">{r.locationCode} {tr("· lot")} {r.lot}{r.expiresAt ? tr(" · exp {v0}", { v0: formatDate(r.expiresAt) }) : ""}</span>
                            <span className="tabular font-medium">{r.quantity}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {o.backorder?.length ? (
                      <p role="note" className="mt-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-text">
                        {tr("Backorder:")} {o.backorder.map((b) => `${b.sku} × ${b.quantity}`).join(", ")}{tr(". These units ship when stock arrives.")}
                      </p>
                    ) : null}
                  </div>
                )}

                <div>
                  <SectionTitle action={task ? <span className="font-mono text-2xs text-muted-foreground">{task.id} · {task.assigneeName ?? tr("Unassigned")}</span> : undefined}>{tr("Lines (")}{o.lines.length})</SectionTitle>
                  <div className="overflow-hidden rounded-md border">
                    <table className="w-full text-[13px]">
                      <thead className="bg-subtle text-xs text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-3 py-2 text-left font-medium">{tr("Product")}</th>
                          <th scope="col" className="px-3 py-2 text-left font-medium">{tr("Location")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Qty")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Picked")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Packed")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Amount")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {o.lines.map((l) => (
                          <tr key={l.sku + l.locationCode} className="border-t">
                            <td className="px-3 py-2">
                              <div className="max-w-[220px] truncate">{l.productName}</div>
                              <div className="font-mono text-2xs text-muted-foreground">{l.sku}</div>
                            </td>
                            <td className="px-3 py-2 font-mono text-2xs">{l.locationCode}</td>
                            <td className="px-3 py-2 text-right tabular">{l.quantity}</td>
                            <td className={cn("px-3 py-2 text-right tabular", l.picked === l.quantity ? "text-success-text" : "text-muted-foreground")}>{l.picked}</td>
                            <td className={cn("px-3 py-2 text-right tabular", l.packed === l.quantity ? "text-success-text" : "text-muted-foreground")}>{l.packed}</td>
                            <td className="px-3 py-2 text-right tabular">{formatCurrency(l.quantity * l.unitPrice, true)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t bg-subtle text-xs">
                        <tr>
                          <td colSpan={5} className="px-3 py-2 text-right text-muted-foreground">{tr("Total")}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular">{formatCurrency(t.value, true)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
                <OrderEditor order={o} />
              </SheetBody>
              <SheetFooter className="justify-between">
                <div className="flex gap-1">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost">
                        {tr("More")} <ChevronDown />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" side="top" className="w-52">
                      <DropdownMenuLabel>{tr("Priority")}</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={o.priority}
                        onValueChange={(v) => {
                          actions.setOrderPriority(o.id, v as Priority);
                          toast.success(tr("Priority set to {label}", { label: PRIORITY[v as Priority].label }));
                        }}
                      >
                        {(["urgent", "high", "normal", "low"] as Priority[]).map((p) => (
                          <DropdownMenuRadioItem key={p} value={p} disabled={closed}>
                            {tx(PRIORITY[p].label)}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => {
                          actions.log({ module: "Outbound", action: "Packing slip printed", entity: o.id, details: "Opened the print dialog", severity: "info" });
                          void printDoc("packing_slip", o.id);
                        }}
                      >
                        <Printer /> {tr("Print packing slip")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          actions.log({ module: "Outbound", action: "Delivery note printed", entity: o.id, details: "Opened the print dialog", severity: "info" });
                          void printDoc("delivery_note", o.id);
                        }}
                      >
                        <Printer /> {tr("Print delivery note")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          navigator.clipboard?.writeText(o.id).catch(() => undefined);
                          toast.success(tr("{id} copied to clipboard", { id: o.id }));
                        }}
                      >
                        <Copy /> {tr("Copy order ID")}
                      </DropdownMenuItem>
                      {!closed && o.status !== "on_hold" && (
                        <DropdownMenuItem
                          onSelect={() => {
                            actions.setOrderStatus(o.id, "on_hold");
                            toast.warning(tr("{id} placed on hold", { id: o.id }));
                          }}
                        >
                          <PauseCircle /> {tr("Place on hold")}
                        </DropdownMenuItem>
                      )}
                      {!closed && (
                        <DropdownMenuItem
                          destructive
                          onSelect={() =>
                            confirm({
                              title: tr("Cancel {id}?", { id: o.id }),
                              description: tr("{customerName} · {length} lines. Reserved stock is released and open pick tasks stop. Cancelled orders can't be reopened.", { customerName: o.customerName, length: o.lines.length }),
                              confirmLabel: tr("Cancel order"),
                              tone: "danger",
                              onConfirm: () => {
                                actions.setOrderStatus(o.id, "cancelled");
                                toast.error(tr("{id} cancelled", { id: o.id }));
                              },
                            })
                          }
                        >
                          <Ban /> {tr("Cancel order")}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {ORDER_NEXT_ACTION[o.status] ? (
                  <Button onClick={advance}>
                    {ORDER_NEXT_ACTION[o.status]} <ArrowRight />
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">{o.shippedAt ? tr("Shipped {v0}", { v0: formatRelative(o.shippedAt) }) : ORDER_STATUS[o.status].label}</span>
                )}
              </SheetFooter>
            </>
          );
        })()}
      </SheetContent>
      {dialog}
    </Sheet>
  );
}
