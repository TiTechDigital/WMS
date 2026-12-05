"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import { kitStock, maxBuildable } from "@/lib/domain/kitting";
import type { Kit } from "@/types";
import { t as tr } from "@/lib/i18n";

function KitCard({ kit }: { kit: Kit }) {
  const { warehouse, inventory, kitBuilds, actions } = useWms();
  const { can } = useAuth();
  const [qty, setQty] = React.useState("1");
  const { max, limiting } = maxBuildable(kit, inventory, warehouse.id);
  const n = Number(qty);
  const bad = !Number.isInteger(n) || n < 1 || n > max;
  const build = () => {
    const err = actions.buildKit(kit.id, n) as string | null | undefined;
    if (err) toast.error(err);
    else toast.success(tr("Built {n} × {name}", { n: n, name: kit.name }));
  };
  return (
    <section aria-label={kit.name} className="space-y-2 rounded-lg border bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{kit.name} <span className="font-mono text-xs text-muted-foreground">{kit.sku}</span></h2>
        <span className="text-xs text-muted-foreground">{tr("In kit stock:")} <strong className="tabular">{kitStock(kitBuilds, kit.id, warehouse.id)}</strong></span>
      </div>
      <p className="text-xs text-muted-foreground">{tr("Components:")} {kit.components.map((c) => `${c.sku} × ${c.quantity}`).join(", ")}</p>
      <p className="text-xs">{tr("Can build")} <strong className="tabular">{max}</strong>{limiting && max < 1000 ? <> {tr("(limited by")} {limiting})</> : null}</p>
      <div className="flex items-end gap-2">
        <label className="text-xs">{tr("Quantity")}<Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} aria-label={tr("Quantity of {name} to build", { name: kit.name })} className="mt-1 w-24" /></label>
        <Button size="sm" disabled={!can("kit.build") || bad} onClick={build} aria-label={tr("Build kits {name}", { name: kit.name })}>{tr("Build kits")}</Button>
      </div>
    </section>
  );
}

export function KittingView() {
  const { warehouse, kits, kitBuilds } = useWms();
  return (
    <div className="space-y-4">
      <PageHeader title={tr("Kitting")} description={tr("Bundle components into sellable kits · {name}", { name: warehouse.name })} />
      <Kpis items={[["Kit definitions", kits.length], ["Build orders", kitBuilds.length], ["Kits built", kitBuilds.reduce((t, b) => t + b.quantity, 0)], ["Components per kit", kits.length ? (kits.reduce((t, k) => t + k.components.length, 0) / kits.length).toFixed(1) : "0"]]} />
      {kits.length === 0 ? <EmptyState title={tr("No kits defined")} /> : <div className="grid gap-3 md:grid-cols-3">{kits.map((k) => <KitCard key={k.id} kit={k} />)}</div>}
      {kitBuilds.length > 0 && (
        <MiniTable caption={tr("Kit build history")} head={["Build", "Kit", { label: "Qty", right: true }, "By", "When"]}>
          {kitBuilds.map((b) => (
            <tr key={b.id}>
              <td className="px-3 py-2 font-mono">{b.id}</td>
              <td className="px-3 py-2">{kits.find((k) => k.id === b.kitId)?.name}</td>
              <td className="px-3 py-2 text-right tabular">{b.quantity}</td>
              <td className="px-3 py-2">{b.by}</td>
              <td className="px-3 py-2">{formatDateTime(b.createdAt)}</td>
            </tr>
          ))}
        </MiniTable>
      )}
    </div>
  );
}
