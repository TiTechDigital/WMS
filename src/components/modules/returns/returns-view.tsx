"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useWms, nowIso } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, inArrayFilter } from "@/components/data-table/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { useQueryFlag } from "@/hooks/use-query-flag";
import { RETURN_STATUS } from "@/lib/status";
import { formatCurrency, formatDateTime, formatNumber } from "@/lib/format";
import { REFERENCE_NOW } from "@/lib/constants";
import { isReturnable, refundValue, returnableQty } from "@/lib/domain/returns";
import { ReturnSheet } from "./return-sheet";
import type { ReturnOrder, ReturnReason } from "@/types";
import { t } from "@/lib/i18n";

export const RETURN_REASONS: ReturnReason[] = ["Damaged in transit", "Wrong item shipped", "Defective", "Customer changed mind", "Not as described"];

export function ReturnsView() {
  const { returns, warehouse } = useWms();
  const { can } = useAuth();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [newOpen, setNewOpen] = React.useState(false);
  useQueryFlag("new", () => setNewOpen(true));

  const rows = React.useMemo(() => returns.map((r) => ({ ...r, units: r.lines.reduce((s, l) => s + l.quantity, 0), value: refundValue(r.lines.map((l) => ({ ...l, receivedQty: l.quantity }))) })), [returns]);
  type Row = (typeof rows)[number];
  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: "id", header: "RMA", meta: { label: "RMA" }, cell: ({ getValue }) => <span className="font-mono text-xs font-medium">{getValue() as string}</span> },
    { accessorKey: "orderId", header: "Order", meta: { label: "Order" }, cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span> },
    { accessorKey: "customerName", header: "Customer", meta: { label: "Customer" } },
    { accessorKey: "reason", header: "Reason", meta: { label: "Reason" }, filterFn: inArrayFilter },
    { accessorKey: "units", header: "Units", meta: { align: "right", label: "Units" }, cell: ({ getValue }) => formatNumber(getValue() as number) },
    { accessorKey: "value", header: "Value", meta: { align: "right", label: "Value" }, cell: ({ getValue }) => formatCurrency(getValue() as number) },
    { accessorKey: "createdAt", header: "Requested", meta: { label: "Requested" }, cell: ({ getValue }) => <span className="text-muted-foreground">{formatDateTime(getValue() as string)}</span> },
    { accessorKey: "status", header: "Status", meta: { label: "Status" }, filterFn: inArrayFilter, cell: ({ row }) => <StatusBadge map={RETURN_STATUS} value={row.original.status} /> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("Returns")}
        description={t("Return authorizations, receipt, inspection and restock · {name}", { name: warehouse.name })}
        actions={
          <Button onClick={() => setNewOpen(true)} disabled={!can("returns.process")} title={can("returns.process") ? undefined : t("Needs the Operator role or higher")}>
            <Plus /> {t("New return")}
          </Button>
        }
      />
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border shadow-card md:grid-cols-4">
        {[
          ["Awaiting authorization", rows.filter((r) => r.status === "requested").length],
          ["Inbound from customers", rows.filter((r) => r.status === "authorized").length],
          ["Closed", rows.filter((r) => r.status === "closed").length],
          ["Open value", formatCurrency(rows.filter((r) => r.status === "requested" || r.status === "authorized").reduce((s, r) => s + r.value, 0))],
        ].map(([k, v]) => (
          <div key={k} className="bg-surface px-4 py-3">
            <div className="text-2xs text-muted-foreground">{k}</div>
            <div className="mt-0.5 text-lg font-semibold tabular">{v}</div>
          </div>
        ))}
      </div>
      <DataTable
        key={warehouse.id}
        caption={t("Returns")}
        columns={columns}
        data={rows}
        searchPlaceholder={t("Search RMA, order, customer, SKU…")}
        searchText={(r) => `${r.id} ${r.orderId} ${r.customerName} ${r.lines.map((l) => l.sku).join(" ")}`}
        facets={[
          { columnId: "status", title: "Status", options: Object.entries(RETURN_STATUS).map(([value, m]) => ({ label: m.label, value })) },
          { columnId: "reason", title: "Reason", options: RETURN_REASONS.map((r) => ({ label: r, value: r })) },
        ]}
        getRowId={(r) => r.id}
        onRowClick={(r) => setOpenId(r.id)}
        exportName={`returns-${warehouse.id}`}
        exportRow={(r) => ({ rma: r.id, order: r.orderId, customer: r.customerName, reason: r.reason, units: r.units, value: r.value, status: r.status, requested: r.createdAt })}
        emptyTitle={t("No returns")}
        emptyDescription={t("Returns requested against shipped orders appear here.")}
      />
      <ReturnSheet id={openId} onOpenChange={(v) => !v && setOpenId(null)} />
      <NewReturnDialog open={newOpen} onOpenChange={setNewOpen} />
    </div>
  );
}

function NewReturnDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { orders, returns, warehouse, actions } = useWms();
  const eligible = React.useMemo(() => orders.filter((o) => isReturnable(o, REFERENCE_NOW)), [orders]);
  const [orderId, setOrderId] = React.useState("");
  const [reason, setReason] = React.useState<ReturnReason>("Damaged in transit");
  const [qty, setQty] = React.useState<Record<string, string>>({});
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const order = eligible.find((o) => o.id === orderId);
  const lines = React.useMemo(() => (order ? returnableQty(order, returns) : []), [order, returns]);

  React.useEffect(() => {
    if (!open) return;
    setOrderId("");
    setReason("Damaged in transit");
    setQty({});
    setNotes("");
    setError(null);
  }, [open]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return setError(t("Select the order being returned."));
    const chosen = lines.map((x) => ({ x, n: Number(qty[x.line.productId] ?? 0) })).filter((c) => c.n > 0);
    if (!chosen.length) return setError(t("Enter a quantity for at least one line."));
    const bad = chosen.find((c) => !Number.isInteger(c.n) || c.n > c.x.available);
    if (bad) return setError(t("{sku}: enter a whole number up to {available}.", { sku: bad.x.line.sku, available: bad.x.available }));
    const r: ReturnOrder = {
      id: `RMA-${Math.floor(3000 + Math.random() * 6999)}`,
      warehouseId: warehouse.id,
      orderId: order.id,
      customerName: order.customerName,
      reason,
      status: "requested",
      createdAt: nowIso(),
      notes: notes.trim() || undefined,
      lines: chosen.map(({ x, n }) => ({ productId: x.line.productId, sku: x.line.sku, productName: x.line.productName, quantity: n, unitPrice: x.line.unitPrice, receivedQty: 0 })),
    };
    actions.createReturn(r);
    toast.success(t("{id} requested", { id: r.id }), { description: t("{v0} units from {id}", { v0: chosen.reduce((s, c) => s + c.n, 0), id: order.id }) });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{t("New return")}</DialogTitle>
            <DialogDescription>{t("Only orders shipped in the last 30 days can be returned.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3.5">
            <Field label={t("Order")} required>
              <Select value={orderId} onValueChange={(v) => { setOrderId(v); setQty({}); setError(null); }}>
                <SelectTrigger>
                  <SelectValue placeholder={t("Select a shipped order")} />
                </SelectTrigger>
                <SelectContent>
                  {eligible.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.id} · {o.customerName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {order && (
              <fieldset className="space-y-2 rounded-md border p-3">
                <legend className="px-1 text-xs font-medium">{t("Quantity to return")}</legend>
                {lines.length === 0 && <p className="text-[13px] text-muted-foreground">{t("Every unit on this order is already in a return.")}</p>}
                {lines.map(({ line, available }) => (
                  <div key={line.productId} className="flex items-center gap-3 text-[13px]">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{line.productName}</div>
                      <div className="font-mono text-2xs text-muted-foreground">{line.sku} {t("· up to")} {available}</div>
                    </div>
                    <Input aria-label={t("Return quantity for {sku}", { sku: line.sku })} inputMode="numeric" className="h-8 w-20 text-right tabular" value={qty[line.productId] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [line.productId]: e.target.value }))} />
                  </div>
                ))}
              </fieldset>
            )}
            <Field label={t("Reason")}>
              <Select value={reason} onValueChange={(v) => setReason(v as ReturnReason)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RETURN_REASONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("Notes")} hint={t("Optional")}>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            {error && (
              <p role="alert" className="text-xs text-danger-text">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit">{t("Request return")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
