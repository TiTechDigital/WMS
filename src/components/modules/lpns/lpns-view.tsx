"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Printer } from "lucide-react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, inArrayFilter } from "@/components/data-table/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { HOLD_STATUS } from "@/lib/status";
import { formatDate, formatNumber } from "@/lib/format";
import { REFERENCE_NOW } from "@/lib/constants";
import { daysToExpiry, isExpired } from "@/lib/domain/expiry";
import { API_MODE } from "@/lib/api-mode";
import { looseUnits } from "@/lib/domain/lpn";
import type { HoldStatus, Lpn } from "@/types";
import { lpnLabelZpl } from "@/lib/domain/labels";
import { useLabelTemplates } from "@/lib/label-store";
import { usePrint } from "@/hooks/use-print";
import { t, tx } from "@/lib/i18n";

export function LpnsView() {
  const { warehouse, lpns, inventory, actions } = useWms();
  const [tab, setTab] = React.useState("lpns");
  const units = lpns.reduce((s, l) => s + l.quantity, 0);
  const held = inventory.filter((r) => r.total > 0 && r.hold && r.hold !== "available");
  const expired = inventory.filter((r) => r.total > 0 && isExpired(r, REFERENCE_NOW));
  return (
    <div className="space-y-4">
      <PageHeader title={t("Pallets & Stock Status")} description={t("License plates, holds and expiry · {name}", { name: warehouse.name })} actions={API_MODE ? <Button variant="outline" onClick={() => (actions as { generateLpns: () => void }).generateLpns()}>{t("Label loose stock")}</Button> : undefined} />
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border shadow-card md:grid-cols-4">
        {[["License plates", formatNumber(lpns.length)], ["Units on LPNs", formatNumber(units)], ["Records on hold", held.length], ["Expired, not yet held", expired.filter((r) => r.hold !== "expired").length]].map(([k, v]) => (
          <div key={k} className="bg-surface px-4 py-3">
            <div className="text-2xs text-muted-foreground">{k}</div>
            <div className="mt-0.5 text-lg font-semibold tabular">{v}</div>
          </div>
        ))}
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="lpns">{t("License plates")}</TabsTrigger>
          <TabsTrigger value="status">{t("Stock status & expiry")}</TabsTrigger>
        </TabsList>
        <TabsContent value="lpns" className="mt-4">
          <LpnTable />
        </TabsContent>
        <TabsContent value="status" className="mt-4">
          <StatusTable />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function LpnTable() {
  const print = usePrint();
  const { zplFor } = useLabelTemplates();
  const { lpns, warehouse, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("lpn.manage");
  const [move, setMove] = React.useState<Lpn | null>(null);
  const [split, setSplit] = React.useState<Lpn | null>(null);
  const columns: ColumnDef<Lpn, unknown>[] = [
    { accessorKey: "id", header: "LPN", meta: { label: "LPN" }, cell: ({ getValue }) => <span className="font-mono text-xs font-medium">{getValue() as string}</span> },
    { accessorKey: "sku", header: "Product", meta: { label: "Product" }, cell: ({ row }) => <div className="max-w-[240px]"><div className="truncate">{row.original.productName}</div><div className="font-mono text-2xs text-muted-foreground">{row.original.sku}</div></div> },
    { accessorKey: "locationCode", header: "Location", meta: { label: "Location" }, cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span> },
    { accessorKey: "lot", header: "Lot", meta: { label: "Lot" }, cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span> },
    { accessorKey: "quantity", header: "Units", meta: { align: "right", label: "Units" }, cell: ({ getValue }) => formatNumber(getValue() as number) },
    { accessorKey: "type", header: "Type", meta: { label: "Type" }, filterFn: inArrayFilter, cell: ({ getValue }) => <Badge>{getValue() as string}</Badge> },
    {
      id: "actions", header: "", enableHiding: false, enableSorting: false,
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={t("Actions for {id}", { id: row.original.id })} onClick={(e) => e.stopPropagation()}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!allowed} onSelect={() => setMove(row.original)}>{t("Move to location…")}</DropdownMenuItem>
            <DropdownMenuItem disabled={!allowed || row.original.quantity < 2} onSelect={() => setSplit(row.original)}>{t("Split…")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
  return (
    <>
      <DataTable
        key={warehouse.id}
        caption={t("License plates")}
        columns={columns}
        data={lpns}
        selectable
        searchPlaceholder={t("Search LPN, SKU, lot or location…")}
        searchText={(r) => `${r.id} ${r.sku} ${r.productName} ${r.lot} ${r.locationCode}`}
        facets={[{ columnId: "type", title: "Type", options: ["pallet", "case", "tote"].map((v) => ({ label: v, value: v })) }]}
        getRowId={(r) => r.id}
        exportName={`lpns-${warehouse.id}`}
        exportRow={(r) => ({ lpn: r.id, sku: r.sku, location: r.locationCode, lot: r.lot, units: r.quantity, type: r.type })}
        bulkActions={(sel, clear) => (
          <>
          <Button size="sm" variant="secondary" onClick={() => void print(sel.map((l) => zplFor("lpn", { id: l.id, sku: l.sku, productName: l.productName, lot: l.lot, quantity: l.quantity, expiresAt: l.expiresAt?.slice(0, 10), locationCode: l.locationCode }, () => lpnLabelZpl(l))).join("\n"), `lpn-labels-${sel.length}.zpl`)}>
            <Printer /> {t("Print labels")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!allowed || sel.length < 2}
            onClick={() => {
              const err = actions.mergeLpns(sel.map((s) => s.id));
              if (err) toast.error(t("Cannot merge"), { description: err });
              else {
                toast.success(t("{length} LPNs merged", { length: sel.length }));
                clear();
              }
            }}
          >
            {t("Merge")} {sel.length}
          </Button>
          </>
        )}
      />
      <MoveDialog lpn={move} onClose={() => setMove(null)} />
      <SplitDialog lpn={split} onClose={() => setSplit(null)} />
    </>
  );
}

function MoveDialog({ lpn, onClose }: { lpn: Lpn | null; onClose: () => void }) {
  const { actions } = useWms();
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  React.useEffect(() => { setCode(""); setError(undefined); }, [lpn?.id]);
  return (
    <Dialog open={!!lpn} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!lpn) return;
          const err = actions.moveLpn(lpn.id, code.trim().toUpperCase());
          if (err) return setError(err);
          toast.success(t("{id} moved to {v1}", { id: lpn.id, v1: code.trim().toUpperCase() }));
          onClose();
        }} noValidate>
          <DialogHeader><DialogTitle>{t("Move")} {lpn?.id}</DialogTitle><DialogDescription>{lpn?.quantity} {t("units of")} {lpn?.sku} {t("from")} {lpn?.locationCode}{t(". The destination must be active, have room, and not hold a different lot of this SKU.")}</DialogDescription></DialogHeader>
          <DialogBody><Field label={t("Destination location")} error={error} required><Input value={code} onChange={(e) => { setCode(e.target.value); setError(undefined); }} placeholder={t("ATL-B-01-01-A-01")} className="font-mono" /></Field></DialogBody>
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>{t("Cancel")}</Button><Button type="submit">{t("Move LPN")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SplitDialog({ lpn, onClose }: { lpn: Lpn | null; onClose: () => void }) {
  const { actions } = useWms();
  const [qty, setQty] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  React.useEffect(() => { setQty(""); setError(undefined); }, [lpn?.id]);
  return (
    <Dialog open={!!lpn} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!lpn) return;
          const err = actions.splitLpn(lpn.id, Number(qty));
          if (err) return setError(err);
          toast.success(t("{id} split", { id: lpn.id }), { description: t("{qty} units moved to a new LPN", { qty: qty }) });
          onClose();
        }} noValidate>
          <DialogHeader><DialogTitle>{t("Split")} {lpn?.id}</DialogTitle><DialogDescription>{t("Create a new LPN in the same location from part of this one.")}</DialogDescription></DialogHeader>
          <DialogBody><Field label={t("Units for the new LPN (of {quantity})", { quantity: lpn?.quantity })} error={error} required><Input inputMode="numeric" value={qty} onChange={(e) => { setQty(e.target.value); setError(undefined); }} /></Field></DialogBody>
          <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>{t("Cancel")}</Button><Button type="submit">{t("Split LPN")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const HOLDS: HoldStatus[] = ["available", "qc_hold", "quarantine", "damaged", "expired"];

function StatusTable() {
  const { inventory, lpns, warehouse, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const allowed = can("stock.hold");
  const rows = React.useMemo(() => inventory.filter((r) => r.total > 0).map((r) => ({ ...r, holdStatus: (r.hold ?? "available") as HoldStatus, days: daysToExpiry(r, REFERENCE_NOW), loose: looseUnits(lpns, r) })), [inventory, lpns]);
  type Row = (typeof rows)[number];
  const expiredToHold = rows.filter((r) => r.days !== null && r.days < 0 && r.holdStatus !== "expired").length;
  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: "sku", header: "Product", meta: { label: "Product" }, cell: ({ row }) => <div className="max-w-[240px]"><div className="truncate">{row.original.productName}</div><div className="font-mono text-2xs text-muted-foreground">{row.original.sku}</div></div> },
    { accessorKey: "locationCode", header: "Location", meta: { label: "Location" }, cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span> },
    { accessorKey: "lot", header: "Lot", meta: { label: "Lot" }, cell: ({ getValue }) => <span className="font-mono text-xs">{getValue() as string}</span> },
    { accessorKey: "total", header: "On hand", meta: { align: "right", label: "On hand" }, cell: ({ getValue }) => formatNumber(getValue() as number) },
    {
      accessorKey: "days", header: "Expiry", meta: { label: "Expiry" },
      sortUndefined: "last",
      cell: ({ row }) => {
        const d = row.original.days;
        if (d === null) return <span className="text-muted-foreground">{t("No expiry")}</span>;
        return <span className={d < 0 ? "font-medium text-danger-text" : d <= 30 ? "font-medium text-warning-text" : ""}>{d < 0 ? t("Expired {v0}d ago", { v0: -d }) : t("{d}d left", { d: d })} <span className="text-2xs text-muted-foreground">({formatDate(row.original.expiresAt!)})</span></span>;
      },
    },
    { accessorKey: "holdStatus", header: "Status", meta: { label: "Status" }, filterFn: inArrayFilter, cell: ({ row }) => <StatusBadge map={HOLD_STATUS} value={row.original.holdStatus} /> },
    {
      id: "actions", header: "", enableHiding: false, enableSorting: false,
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="secondary" disabled={!allowed} aria-label={t("Change status of {sku} at {locationCode}", { sku: row.original.sku, locationCode: row.original.locationCode })}>{t("Set status")}</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t("Set stock status")}</DropdownMenuLabel>
            {HOLDS.filter((h) => h !== row.original.holdStatus).map((h) => (
              <DropdownMenuItem key={h} onSelect={() => { actions.setInventoryHold(row.original.id, h); toast.success(`${row.original.sku}: ${HOLD_STATUS[h].label}`); }}>{tx(HOLD_STATUS[h].label)}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
  return (
    <>
      <DataTable
        key={warehouse.id}
        caption={t("Stock status and expiry")}
        columns={columns}
        data={rows}
        initialSorting={[{ id: "days", desc: false }]}
        searchPlaceholder={t("Search SKU, lot or location…")}
        searchText={(r) => `${r.sku} ${r.productName} ${r.lot} ${r.locationCode}`}
        facets={[{ columnId: "holdStatus", title: "Status", options: HOLDS.map((h) => ({ label: HOLD_STATUS[h].label, value: h })) }]}
        getRowId={(r) => r.id}
        exportName={`stock-status-${warehouse.id}`}
        exportRow={(r) => ({ sku: r.sku, location: r.locationCode, lot: r.lot, on_hand: r.total, expires: r.expiresAt ?? "", days_left: r.days ?? "", status: r.holdStatus })}
        toolbar={
          <Button size="sm" variant="secondary" disabled={!allowed || expiredToHold === 0} onClick={() => confirm({ title: t("Quarantine {expiredToHold} expired record{v1:|s}?", { expiredToHold: expiredToHold, v1: expiredToHold }), description: t("Expired stock is put on hold so it can never be allocated or picked. It stays on hand until written off."), confirmLabel: t("Quarantine expired"), tone: "danger", onConfirm: () => { const n = actions.quarantineExpired(); toast.success(t("{n} records quarantined", { n: n })); } })}>
            {t("Quarantine expired (")}{expiredToHold})
          </Button>
        }
      />
      {dialog}
    </>
  );
}
