"use client";

import * as React from "react";
import { toast } from "sonner";
import { usePrint } from "@/hooks/use-print";
import { useOrderDocument } from "@/hooks/use-order-document";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/format";
import { code128Bars } from "@/lib/barcode";
import { ORIGIN_STATE, bolHtml, cartonize, labelZpl, manifestHtml, packItemsFor, rateShop } from "@/lib/domain/shipping";
import type { Order, Shipment } from "@/types";
import { API_MODE } from "@/lib/api-mode";
import { LiveCarriers } from "./live-carriers";
import { useAiPageContext } from "@/components/ai/ai-context";
import { t as tr } from "@/lib/i18n";

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Barcode({ text }: { text: string }) {
  const { bars, width } = code128Bars(text);
  return (
    <svg role="img" aria-label={tr("Barcode {text}", { text: text })} viewBox={`-10 0 ${width + 20} 40`} className="h-12 w-full max-w-xs bg-white">
      {bars.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={40} fill="#000" />)}
    </svg>
  );
}

export function ShippingView() {
  const print = usePrint();
  const { warehouse, orders, products, shipments, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("ship.label");
  const [selected, setSelected] = React.useState<string | null>(null);
  useAiPageContext("order", selected);

  const live = shipments.filter((s) => s.status === "labelled");
  const candidates = orders.filter((o) => (o.status === "packing" || o.status === "ready_to_ship") && !live.some((s) => s.orderId === o.id));
  const order = orders.find((o) => o.id === selected) ?? null;

  const plan = React.useMemo(() => {
    if (!order) return null;
    const pack = cartonize(packItemsFor(order, products));
    const rates = rateShop(pack.cartons, ORIGIN_STATE[warehouse.id] ?? "GA", order.shippingAddress);
    return { pack, rates };
  }, [order, products, warehouse.id]);

  const buy = (o: Order, rate: { carrier: string; service: string; cost: number; days: number }) => {
    if (!plan) return;
    const sh = actions.createShipment(o.id, rate, plan.pack.cartons.map((c) => ({ cartonCode: c.type.code, weightKg: c.weightKg, items: c.items })));
    if (sh) { toast.success(tr("Labels created for {id}", { id: o.id }), { description: tr("{length} carton(s) · {carrier} {service}", { length: sh.cartons.length, carrier: sh.carrier, service: sh.service }) }); setSelected(null); }
  };

  const zpl = (sh: Shipment) => {
    const o = orders.find((x) => x.id === sh.orderId);
    if (!o) return;
    const text = sh.cartons.map((c) => labelZpl({ from: { name: warehouse.name, city: warehouse.city.split(",")[0], state: ORIGIN_STATE[warehouse.id] ?? "" }, to: { ...o.shippingAddress, name: o.customerName }, carrier: sh.carrier, service: sh.service, tracking: c.tracking, seq: c.seq, of: sh.cartons.length, orderId: o.id, weightKg: c.weightKg })).join("\n");
    download(`${sh.id}.zpl`, text, "text/plain");
  };
  const printLabels = (sh: Shipment) => {
    const o = orders.find((x) => x.id === sh.orderId);
    if (!o) return;
    const text = sh.cartons.map((c) => labelZpl({ from: { name: warehouse.name, city: warehouse.city.split(",")[0], state: ORIGIN_STATE[warehouse.id] ?? "" }, to: { ...o.shippingAddress, name: o.customerName }, carrier: sh.carrier, service: sh.service, tracking: c.tracking, seq: c.seq, of: sh.cartons.length, orderId: o.id, weightKg: c.weightKg })).join("\n");
    void print(text, `${sh.id}.zpl`);
  };
  const printDoc = useOrderDocument();
  const manifest = (carrier: string) => download(`${carrier}-manifest.html`, manifestHtml(carrier, warehouse.name, live.filter((s) => s.carrier === carrier), new Date().toISOString().slice(0, 10)), "text/html");
  const bol = (sh: Shipment) => {
    const o = orders.find((x) => x.id === sh.orderId);
    if (o) download(`${sh.id}-bol.html`, bolHtml({ id: `BOL-${sh.id}`, site: warehouse.name, carrier: sh.carrier, consignee: { ...o.shippingAddress, name: o.customerName }, cartons: sh.cartons.length, weightKg: sh.cartons.reduce((t, c) => t + c.weightKg, 0), orderIds: [o.id], dateIso: sh.createdAt.slice(0, 10) }), "text/html");
  };
  const carriers = [...new Set(live.map((s) => s.carrier))];

  return (
    <div className="space-y-4">
      <PageHeader title={tr("Shipping")} description={tr("Cartonization, rate shopping, labels and carrier documents · {name}", { name: warehouse.name })} />
      {API_MODE ? <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{tr("The Live carriers tab buys real labels from the carriers connected in Settings. The other tabs use a built-in sample rate table and contact no carrier.")}</p> : <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{tr("Rates come from a built-in sample rate table, not live carrier quotes. Labels are ZPL files ready for a Zebra-class printer; no carrier account is contacted.")}</p>}
      <Kpis items={[["Ready to label", candidates.length], ["Labelled shipments", live.length], ["Cartons", live.reduce((t, s) => t + s.cartons.length, 0)], ["Freight spend", `$${live.reduce((t, s) => t + s.cost, 0).toFixed(2)}`]]} />
      <Tabs defaultValue={API_MODE ? "live" : "label"}>
        <TabsList>
          {API_MODE && <TabsTrigger value="live">{tr("Live carriers")}</TabsTrigger>}
          <TabsTrigger value="label">{tr("Create labels")}</TabsTrigger>
          <TabsTrigger value="shipments">{tr("Shipments")}</TabsTrigger>
          <TabsTrigger value="manifests">{tr("Manifests")}</TabsTrigger>
        </TabsList>

        {API_MODE && <TabsContent value="live"><LiveCarriers allowed={allowed} /></TabsContent>}

        <TabsContent value="label" className="space-y-3">
          {candidates.length === 0 ? <EmptyState title={tr("Nothing to ship")} description={tr("Orders appear here once they reach packing.")} /> : (
            <MiniTable caption={tr("Orders ready for labelling")} head={["Order", "Customer", "Destination", "Lines", { label: "Action", right: true }]}>
              {candidates.slice(0, 25).map((o) => (
                <tr key={o.id}>
                  <td className="px-3 py-2 font-mono">{o.id}</td>
                  <td className="px-3 py-2">{o.customerName}</td>
                  <td className="px-3 py-2">{o.shippingAddress.city}, {o.shippingAddress.state}</td>
                  <td className="px-3 py-2">{o.lines.length}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant={selected === o.id ? "default" : "outline"} onClick={() => setSelected(o.id)} aria-label={tr("Rate & label {id}", { id: o.id })}>{tr("Rate & label")}</Button></td>
                </tr>
              ))}
            </MiniTable>
          )}
          {order && plan && (
            <section aria-label={tr("Shipping plan for {id}", { id: order.id })} className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
              <h2 className="text-sm font-semibold">{tr("Plan for")} {order.id}</h2>
              <MiniTable caption={tr("Cartonization")} head={["Carton", "Contents", { label: "Weight kg", right: true }, { label: "Fill", right: true }]}>
                {plan.pack.cartons.map((c, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2">#{i + 1} · {c.type.name}{c.hazmat && <Badge tone="danger" className="ml-2">{tr("Hazmat")}</Badge>}</td>
                    <td className="px-3 py-2">{c.items.map((x) => `${x.sku} × ${x.quantity}`).join(", ")}</td>
                    <td className="px-3 py-2 text-right tabular">{c.weightKg.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right tabular">{c.fillPct}%</td>
                  </tr>
                ))}
              </MiniTable>
              {plan.pack.unpackable.length > 0 && <p role="alert" className="text-sm text-destructive">{tr("Too large for parcel, needs freight:")} {plan.pack.unpackable.map((u) => u.sku).join(", ")}</p>}
              {plan.rates.length === 0 ? <p className="text-sm text-muted-foreground">{tr("No service can carry this shipment.")}</p> : (
                <MiniTable caption={tr("Carrier rates")} head={["Service", "Transit", "Notes", { label: "Cost", right: true }, { label: "", right: true }]}>
                  {plan.rates.map((r) => (
                    <tr key={`${r.carrier}${r.service}`}>
                      <td className="px-3 py-2">{r.carrier} {r.service}{r.cheapest && <Badge tone="success" className="ml-2">{tr("Cheapest")}</Badge>}{r.fastest && <Badge tone="primary" className="ml-2">{tr("Fastest")}</Badge>}</td>
                      <td className="px-3 py-2">{r.days} {tr("day")}{r.days > 1 ? "s" : ""}</td>
                      <td className="px-3 py-2 text-muted-foreground">{r.breakdown}</td>
                      <td className="px-3 py-2 text-right tabular">${r.cost.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right"><Button size="sm" disabled={!allowed || plan.pack.unpackable.length > 0} title={allowed ? undefined : tr("Needs the Operator role")} onClick={() => buy(order, r)} aria-label={tr("Buy {carrier} {service} label", { carrier: r.carrier, service: r.service })}>{tr("Buy label")}</Button></td>
                    </tr>
                  ))}
                </MiniTable>
              )}
            </section>
          )}
        </TabsContent>

        <TabsContent value="shipments" className="space-y-3">
          {shipments.length === 0 ? <EmptyState title={tr("No shipments yet")} description={tr("Buy a label to create one.")} /> : shipments.map((sh) => (
            <section key={sh.id} aria-label={tr("Shipment {id}", { id: sh.id })} className="space-y-2 rounded-lg border bg-surface p-4 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{sh.id} · {sh.orderId} <Badge tone={sh.status === "voided" ? "neutral" : "success"} className="ml-1">{sh.status}</Badge></h2>
                <span className="text-xs text-muted-foreground">{sh.carrier} {sh.service} · ${sh.cost.toFixed(2)} · {formatDateTime(sh.createdAt)}</span>
              </div>
              {sh.cartons.map((c) => (
                <div key={c.tracking} className="flex flex-wrap items-center gap-3 text-xs">
                  <span>{tr("Carton")} {c.seq}/{sh.cartons.length} · {c.weightKg.toFixed(2)} {tr("kg")}</span>
                  <span className="font-mono">{c.tracking}</span>
                  {sh.status === "labelled" && <Barcode text={c.tracking} />}
                </div>
              ))}
              {sh.status === "labelled" && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => printLabels(sh)} aria-label={tr("Print labels for {id}", { id: sh.id })}>{tr("Print labels")}</Button>
                  <Button size="sm" variant="outline" onClick={() => zpl(sh)} aria-label={tr("Download ZPL labels for {id}", { id: sh.id })}>{tr("ZPL labels")}</Button>
                  <Button size="sm" variant="outline" onClick={() => void printDoc("packing_slip", sh.orderId)} aria-label={tr("Print packing slip for {id}", { id: sh.id })}>{tr("Packing slip")}</Button>
                  <Button size="sm" variant="outline" onClick={() => void printDoc("delivery_note", sh.orderId)} aria-label={tr("Print delivery note for {id}", { id: sh.id })}>{tr("Delivery note")}</Button>
                  <Button size="sm" variant="outline" onClick={() => bol(sh)} aria-label={tr("Download BOL for {id}", { id: sh.id })}>{tr("BOL")}</Button>
                  <Button size="sm" variant="outline" disabled={!allowed} onClick={() => (actions.voidShipment(sh.id) ? toast.success(tr("{id} voided", { id: sh.id })) : toast.error(tr("Cannot void a shipped order")))} aria-label={tr("Void {id}", { id: sh.id })}>{tr("Void")}</Button>
                </div>
              )}
            </section>
          ))}
        </TabsContent>

        <TabsContent value="manifests" className="space-y-3">
          {carriers.length === 0 ? <EmptyState title={tr("No open manifests")} description={tr("Labelled shipments are grouped per carrier here.")} /> : (
            <MiniTable caption={tr("Carrier manifests")} head={["Carrier", { label: "Shipments", right: true }, { label: "Cartons", right: true }, { label: "", right: true }]}>
              {carriers.map((c) => {
                const ss = live.filter((s) => s.carrier === c);
                return (
                  <tr key={c}>
                    <td className="px-3 py-2">{c}</td>
                    <td className="px-3 py-2 text-right tabular">{ss.length}</td>
                    <td className="px-3 py-2 text-right tabular">{ss.reduce((t, s) => t + s.cartons.length, 0)}</td>
                    <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => manifest(c)} aria-label={tr("Download {c} manifest", { c: c })}>{tr("Download manifest")}</Button></td>
                  </tr>
                );
              })}
            </MiniTable>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
