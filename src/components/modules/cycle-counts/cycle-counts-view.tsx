"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useWms, nowIso, CURRENT_USER } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, inArrayFilter } from "@/components/data-table/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { useQueryFlag } from "@/hooks/use-query-flag";
import { COUNT_STATUS } from "@/lib/status";
import { formatDateTime, formatNumber } from "@/lib/format";
import { REFERENCE_NOW } from "@/lib/constants";
import { buildCountLines, countSummary, staleLocations, zoneOf } from "@/lib/domain/cycle-count";
import { CountSheet } from "./count-sheet";
import type { CycleCount } from "@/types";
import { t, tx } from "@/lib/i18n";

export function CycleCountsView() {
  const { cycleCounts, warehouse, actions } = useWms();
  const { can } = useAuth();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [newOpen, setNewOpen] = React.useState(false);
  useQueryFlag("new", () => setNewOpen(true));

  const rows = React.useMemo(() => cycleCounts.map((c) => ({ ...c, ...countSummary(c) })), [cycleCounts]);
  type Row = (typeof rows)[number];
  const open = rows.filter((r) => r.status === "scheduled" || r.status === "in_progress" || r.status === "review");
  const done = rows.filter((r) => r.status === "completed");
  const avgAccuracy = done.length ? done.reduce((s, r) => s + r.accuracy, 0) / done.length : 1;

  const columns: ColumnDef<Row, unknown>[] = [
    { accessorKey: "id", header: "Count", meta: { label: "Count" }, cell: ({ getValue }) => <span className="font-mono text-xs font-medium">{getValue() as string}</span> },
    { accessorKey: "name", header: "Name", meta: { label: "Name" } },
    { accessorKey: "lines", header: "Lines", meta: { align: "right", label: "Lines" }, cell: ({ getValue }) => formatNumber(getValue() as number) },
    {
      id: "progress",
      header: "Progress",
      meta: { label: "Progress" },
      accessorFn: (r) => (r.lines ? r.counted / r.lines : 0),
      cell: ({ row }) => (
        <div className="flex w-32 items-center gap-2">
          <Progress value={row.original.lines ? (row.original.counted / row.original.lines) * 100 : 0} aria-label={t("{id} progress", { id: row.original.id })} />
          <span className="text-2xs tabular text-muted-foreground">{row.original.counted}/{row.original.lines}</span>
        </div>
      ),
    },
    { accessorKey: "variances", header: "Variances", meta: { align: "right", label: "Variances" }, cell: ({ row }) => (row.original.counted === 0 ? <span className="text-muted-foreground">—</span> : row.original.variances) },
    { accessorKey: "assignedTo", header: "Counter", meta: { label: "Counter" }, cell: ({ getValue }) => (getValue() as string) ?? <span className="text-muted-foreground">{t("Unassigned")}</span> },
    { accessorKey: "scheduledFor", header: "Scheduled", meta: { label: "Scheduled" }, cell: ({ getValue }) => <span className="text-muted-foreground">{formatDateTime(getValue() as string)}</span> },
    { accessorKey: "status", header: "Status", meta: { label: "Status" }, filterFn: inArrayFilter, cell: ({ row }) => <StatusBadge map={COUNT_STATUS} value={row.original.status} /> },
    {
      id: "actions",
      header: "",
      enableHiding: false,
      enableSorting: false,
      cell: ({ row }) => {
        const c = row.original;
        const label = c.status === "scheduled" ? "Start" : c.status === "in_progress" ? "Continue" : c.status === "review" ? "Review" : "View";
        return (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`${label} ${c.id}`}
            onClick={(e) => {
              e.stopPropagation();
              if (c.status === "scheduled" && can("inventory.adjust")) actions.startCycleCount(c.id);
              setOpenId(c.id);
            }}
          >
            {tx(label)}
          </Button>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("Cycle Counts")}
        description={t("Blind counts by zone, variance review and automatic adjustments · {name}", { name: warehouse.name })}
        actions={
          <Button onClick={() => setNewOpen(true)} disabled={!can("count.manage")} title={can("count.manage") ? undefined : t("Needs the Supervisor role or higher")}>
            <Plus /> {t("New count")}
          </Button>
        }
      />
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border shadow-card md:grid-cols-4">
        {[
          ["Open counts", open.length],
          ["Awaiting review", rows.filter((r) => r.status === "review").length],
          ["Lines with variance (open)", open.reduce((s, r) => s + r.variances, 0)],
          ["Avg. record accuracy", `${(avgAccuracy * 100).toFixed(1)}%`],
        ].map(([k, v]) => (
          <div key={k} className="bg-surface px-4 py-3">
            <div className="text-2xs text-muted-foreground">{k}</div>
            <div className="mt-0.5 text-lg font-semibold tabular">{v}</div>
          </div>
        ))}
      </div>
      <DataTable
        key={warehouse.id}
        caption={t("Cycle counts")}
        columns={columns}
        data={rows}
        searchPlaceholder={t("Search count, zone, counter…")}
        searchText={(r) => `${r.id} ${r.name} ${r.scope} ${r.assignedTo ?? ""}`}
        facets={[{ columnId: "status", title: "Status", options: Object.entries(COUNT_STATUS).map(([value, m]) => ({ label: m.label, value })) }]}
        getRowId={(r) => r.id}
        onRowClick={(r) => setOpenId(r.id)}
        exportName={`cycle-counts-${warehouse.id}`}
        exportRow={(r) => ({ count: r.id, name: r.name, zone: r.scope, lines: r.lines, counted: r.counted, variances: r.variances, net_units: r.netUnits, net_value: r.netValue, status: r.status })}
        emptyTitle={t("No cycle counts yet")}
        emptyDescription={t("Schedule a count for a zone to start verifying stock accuracy.")}
      />
      <CountSheet id={openId} onOpenChange={(v) => !v && setOpenId(null)} />
      <NewCountDialog open={newOpen} onOpenChange={setNewOpen} />
    </div>
  );
}

function NewCountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { inventory, locations, products, warehouse, actions } = useWms();
  const zones = React.useMemo(() => [...new Set(inventory.filter((r) => r.total > 0).map((r) => zoneOf(r.locationCode)))].filter(Boolean).sort(), [inventory]);
  const stale = React.useMemo(() => staleLocations(locations, REFERENCE_NOW), [locations]);
  const staleByZone = React.useMemo(() => stale.reduce<Record<string, number>>((m, l) => ((m[l.zone] = (m[l.zone] ?? 0) + 1), m), {}), [stale]);
  const [zone, setZone] = React.useState("");
  const [limit, setLimit] = React.useState("25");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setZone(Object.entries(staleByZone).sort((a, b) => b[1] - a[1])[0]?.[0] ?? zones[0] ?? "");
    setLimit("25");
    setError(null);
  }, [open, zones, staleByZone]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(limit);
    if (!zone) return setError(t("Choose a zone."));
    if (!Number.isInteger(n) || n < 1 || n > 200) return setError(t("Lines must be a whole number between 1 and 200."));
    const lines = buildCountLines(inventory, products, { zone, limit: n });
    if (!lines.length) return setError(t("Zone {zone} has no stocked locations to count.", { zone: zone }));
    const c: CycleCount = {
      id: `CC-${Math.floor(5000 + Math.random() * 4999)}`,
      warehouseId: warehouse.id,
      name: `Zone ${zone} cycle count`,
      scope: zone,
      status: "scheduled",
      scheduledFor: nowIso(),
      createdBy: CURRENT_USER.name,
      createdAt: nowIso(),
      lines,
    };
    actions.createCycleCount(c);
    toast.success(t("{id} scheduled", { id: c.id }), { description: t("{length} lines in zone {zone}", { length: lines.length, zone: zone }) });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{t("New cycle count")}</DialogTitle>
            <DialogDescription>{t("Quantities are snapshotted now and hidden from the counter.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3.5">
            <Field label={t("Zone")} hint={zone && staleByZone[zone] ? t("{v0} locations here have not been counted in 90+ days.", { v0: staleByZone[zone] }) : undefined} required>
              <Select value={zone} onValueChange={setZone}>
                <SelectTrigger>
                  <SelectValue placeholder={t("Select zone")} />
                </SelectTrigger>
                <SelectContent>
                  {zones.map((z) => (
                    <SelectItem key={z} value={z}>
                      {t("Zone")} {z}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("Max lines")} hint={t("Keep a count to one shift's work.")} error={error ?? undefined} required>
              <Input inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit">{t("Schedule count")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
