"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import type { SerialStatus } from "@/types";

const TONE: Record<SerialStatus, BadgeTone> = { in_stock: "success", shipped: "primary", returned: "warning", scrapped: "neutral" };

export function SerialsView() {
  const { warehouse, inventory, products, serials, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("lpn.manage");
  const [productId, setProductId] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [text, setText] = React.useState("");
  const [errors, setErrors] = React.useState<string[]>([]);
  const [q, setQ] = React.useState("");
  const [shipOn, setShipOn] = React.useState<Record<string, string>>({});

  const stocked = React.useMemo(() => [...new Map(inventory.filter((r) => r.total > 0).map((r) => [r.productId, r])).values()].slice(0, 300), [inventory]);
  const locs = inventory.filter((r) => r.productId === productId && r.total > 0);
  const lotFor = locs.find((r) => r.locationCode === location)?.lot ?? "";

  const register = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = actions.registerSerials(productId, location, lotFor, text) as string[] | undefined;
    setErrors(errs ?? []);
    if (errs && errs.length === 0) { toast.success("Serial numbers registered"); setText(""); }
  };
  const move = (serial: string, status: SerialStatus, ref?: string) => {
    const err = actions.setSerialStatus(serial, status, ref) as string | null | undefined;
    if (err) toast.error(err);
    else toast.success(`${serial} ${status.replace("_", " ")}`);
  };
  const rows = serials.filter((u) => q === "" || `${u.serial} ${u.sku} ${u.orderId ?? ""}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-4">
      <PageHeader title="Serial Numbers" description={`Track individual units from stock to customer and back · ${warehouse.name}`} />
      <Kpis items={[["Registered", serials.length], ["In stock", serials.filter((u) => u.status === "in_stock").length], ["Shipped", serials.filter((u) => u.status === "shipped").length], ["Returned or scrapped", serials.filter((u) => u.status === "returned" || u.status === "scrapped").length]]} />
      <form onSubmit={register} aria-label="Register serial numbers" className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <div className="flex flex-wrap gap-3">
          <label className="text-xs">Product
            <select value={productId} onChange={(e) => { setProductId(e.target.value); setLocation(""); }} className="mt-1 block h-9 w-64 max-w-full rounded-md border bg-surface px-2 text-sm">
              <option value="">Select…</option>
              {stocked.map((r) => <option key={r.productId} value={r.productId}>{r.sku} · {products.find((p) => p.id === r.productId)?.name ?? r.productName}</option>)}
            </select>
          </label>
          <label className="text-xs">Location
            <select value={location} onChange={(e) => setLocation(e.target.value)} className="mt-1 block h-9 w-56 max-w-full rounded-md border bg-surface px-2 text-sm">
              <option value="">Select…</option>
              {locs.map((r) => <option key={r.id} value={r.locationCode}>{r.locationCode} ({r.total})</option>)}
            </select>
          </label>
        </div>
        <label className="block text-xs">Serial numbers (one per line, or scan them in)
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="mt-1 block w-full max-w-xl rounded-md border bg-surface p-2 font-mono text-sm" />
        </label>
        <Button type="submit" disabled={!allowed || !productId || !location || !text.trim()} title={allowed ? undefined : "Needs the Operator role"}>Register serials</Button>
        {errors.length > 0 && <ul role="alert" className="text-sm text-danger-text">{errors.slice(0, 6).map((e) => <li key={e}>{e}</li>)}{errors.length > 6 && <li>…and {errors.length - 6} more</li>}</ul>}
      </form>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a serial, SKU or order" aria-label="Find serial" className="max-w-xs" />
      {rows.length === 0 ? <EmptyState title="No serial numbers" description="Register serials for stock on hand to start tracking units." /> : (
        <MiniTable caption="Serial numbers" head={["Serial", "SKU", "Location", "Status", "Last event", { label: "Actions", right: true }]}>
          {rows.slice(0, 200).map((u) => {
            const last = u.history[u.history.length - 1];
            return (
              <tr key={u.serial}>
                <td className="px-3 py-2 font-mono">{u.serial}</td>
                <td className="px-3 py-2">{u.sku}</td>
                <td className="px-3 py-2">{u.locationCode}</td>
                <td className="px-3 py-2"><Badge tone={TONE[u.status]}>{u.status.replace("_", " ")}</Badge>{u.orderId && <span className="ml-2 font-mono text-xs">{u.orderId}</span>}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{last.by} · {formatDateTime(last.at)}</td>
                <td className="px-3 py-2 text-right">
                  <span className="inline-flex flex-wrap items-center justify-end gap-1">
                    {u.status === "in_stock" && <>
                      <Input aria-label={`Order for ${u.serial}`} placeholder="Order ID" value={shipOn[u.serial] ?? ""} onChange={(e) => setShipOn((s) => ({ ...s, [u.serial]: e.target.value }))} className="h-8 w-28" />
                      <Button size="sm" variant="outline" disabled={!allowed} onClick={() => move(u.serial, "shipped", (shipOn[u.serial] ?? "").trim())} aria-label={`Ship ${u.serial}`}>Ship</Button>
                      <Button size="sm" variant="outline" disabled={!allowed} onClick={() => move(u.serial, "scrapped")} aria-label={`Scrap ${u.serial}`}>Scrap</Button>
                    </>}
                    {u.status === "shipped" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => move(u.serial, "returned")} aria-label={`Return ${u.serial}`}>Return</Button>}
                    {u.status === "returned" && <>
                      <Button size="sm" variant="outline" disabled={!allowed} onClick={() => move(u.serial, "in_stock")} aria-label={`Restock ${u.serial}`}>Restock</Button>
                      <Button size="sm" variant="outline" disabled={!allowed} onClick={() => move(u.serial, "scrapped")} aria-label={`Scrap ${u.serial}`}>Scrap</Button>
                    </>}
                  </span>
                </td>
              </tr>
            );
          })}
        </MiniTable>
      )}
    </div>
  );
}
