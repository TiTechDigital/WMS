"use client";

import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { EmptyState } from "@/components/shared/empty-state";
import { api } from "@/lib/api-session";
import type { CarrierAccount, CarrierAddress, CarrierRateResult, ServicePoint } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { CarrierLogo } from "@/components/shared/carrier-logo";
import { t } from "@/lib/i18n";
import { TrackingLinkButton } from "@/components/modules/tracking/tracking-link-dialog";

interface Line { productId: string; sku: string; name: string; quantity: number }
interface Ord { id: string; number: string; customer: string; status: string; lines: Line[]; shipTo: CarrierAddress | null }
interface Carton { weight: string; l: string; w: string; h: string; qty: Record<string, string> }
interface Ship { id: string; number: string; orderNumber: string; carrier: string; service: string; cost: number; currency: string; status: string; trackingStatus: string; createdAt: string; carrierAccountId: string | null; trackingCheckedAt: string | null;
  cartons: { seq: number; tracking: string; trackingUrl: string | null; hasLabel: boolean; labelFormat: string | null }[] }
const blank: CarrierAddress = { name: "", street1: "", city: "", postalCode: "", country: "IT" };
const tone = (s: string) => (s === "delivered" ? "success" : s === "exception" || s === "returned" ? "danger" : s === "created" ? "neutral" : "primary") as "success" | "danger" | "neutral" | "primary";

/** Real prices, labels and tracking from the carriers connected in Settings. Works on the server's own orders. */
export function LiveCarriers({ allowed }: { allowed: boolean }) {
  const [sites, setSites] = React.useState<{ id: string; name: string }[]>([]);
  const [siteId, setSiteId] = React.useState("");
  const [accounts, setAccounts] = React.useState<CarrierAccount[]>([]);
  const [orders, setOrders] = React.useState<Ord[]>([]);
  const [ships, setShips] = React.useState<Ship[]>([]);
  const [orderId, setOrderId] = React.useState("");
  const [to, setTo] = React.useState<CarrierAddress>(blank);
  const [cartons, setCartons] = React.useState<Carton[]>([]);
  const [results, setResults] = React.useState<CarrierRateResult[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [points, setPoints] = React.useState<Record<string, ServicePoint[]>>({});
  const [chosen, setChosen] = React.useState<Record<string, string>>({});
  const fail = (e: unknown) => toast.error((e as Error).message);

  React.useEffect(() => { void Promise.all([api.sites(), api.carrierAccounts()]).then(([s, a]) => { setSites(s.sites); setSiteId((cur) => cur || s.sites[0]?.id || ""); setAccounts(a.accounts); }).catch(fail); }, []);
  const refresh = React.useCallback(async () => {
    if (!siteId) return;
    const [o, s] = await Promise.all([api.orders(siteId), api.shipments(siteId)]);
    setOrders((o.orders as unknown as Ord[]).filter((x) => x.status === "allocated" || x.status === "picked"));
    setShips(s.shipments as unknown as Ship[]);
  }, [siteId]);
  React.useEffect(() => { void refresh().catch(fail); }, [refresh]);

  const order = orders.find((o) => o.id === orderId) ?? null;
  const live = new Set(ships.filter((s) => s.status === "labelled").map((s) => s.orderNumber));
  const open = orders.filter((o) => !live.has(o.number));
  function pick(id: string) {
    const o = orders.find((x) => x.id === id);
    setOrderId(id); setResults(null); setPoints({}); setChosen({});
    setTo(o?.shipTo ?? { ...blank, name: o?.customer ?? "" });
    setCartons(o ? [{ weight: "1", l: "30", w: "20", h: "15", qty: Object.fromEntries(o.lines.map((l) => [l.productId, String(l.quantity)])) }] : []);
  }
  const body = () => {
    if (!order) throw new Error(t("Pick an order first."));
    const parcels = cartons.map((c, i) => ({
      cartonCode: `CTN-${i + 1}`, weightKg: Number(c.weight), lengthCm: Number(c.l) || undefined, widthCm: Number(c.w) || undefined, heightCm: Number(c.h) || undefined,
      items: order.lines.map((l) => ({ productId: l.productId, quantity: Math.floor(Number(c.qty[l.productId]) || 0) })).filter((x) => x.quantity > 0),
    }));
    if (parcels.some((p) => !(p.weightKg > 0) || !p.items.length)) throw new Error(t("Every carton needs a weight and at least one item."));
    return { orderId: order.id, parcels, shipTo: { ...to, country: to.country.toUpperCase() } };
  };
  async function getRates() {
    setBusy(true);
    try { setResults((await api.carrierRates(siteId, body())).results); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function findPoints(accountId: string, service: string, carrier: string) {
    setBusy(true);
    try {
      const r = await api.servicePoints(siteId, { accountId, carrier, country: to.country, postalCode: to.postalCode });
      setPoints((p) => ({ ...p, [service]: r.points }));
      if (!r.points.length) toast.error(t("No pickup point found near this postcode."));
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function buy(accountId: string, service: string) {
    setBusy(true);
    try {
      const r = await api.buyLiveLabel(siteId, { ...body(), accountId, service, servicePoint: chosen[service] });
      toast.success(t("Label bought"), { description: r.trackings.join(", ") });
      setResults(null); setOrderId(""); setPoints({}); setChosen({});
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function trackIt(s: Ship) {
    setBusy(true);
    try { const r = await api.trackShipment(siteId, s.id); toast.success(`${s.number}: ${r.trackingStatus.replace(/_/g, " ")}`, { description: r.events[0]?.description ?? r.note }); await refresh(); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function voidIt(s: Ship) {
    if (!window.confirm(t("Cancel these labels?"))) return;
    setBusy(true);
    try {
      let r;
      try { r = await api.voidShipment(siteId, s.id); }
      catch (e) { if (!window.confirm(`${(e as Error).message}\n\n${t("Void it here anyway? Do this only if the carrier already cancelled it.")}`)) throw e; r = await api.voidShipment(siteId, s.id, true); }
      toast.success(t("Labels voided"), { description: r.carrierNote ?? undefined });
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  const setC = (i: number, p: Partial<Carton>) => setCartons((all) => all.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const upd = (p: Partial<CarrierAddress>) => setTo((a) => ({ ...a, ...p }));

  if (accounts.filter((a) => a.active && a.reviewStatus === "approved").length === 0) return <EmptyState title={t("No carrier connected")} description={t("Connect GLS, BRT, DHL, UPS or your own carrier in Settings → Integrations → Carriers.")} />;
  return (
    <div className="space-y-4">
      {sites.length > 1 && <Field label={t("Warehouse")}><Select value={siteId} onValueChange={(v) => { setSiteId(v); setOrderId(""); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select></Field>}
      <section className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <h2 className="text-sm font-semibold">{t("Buy a label")}</h2>
        {open.length === 0 ? <p className="text-sm text-muted-foreground">{t("No order is ready for a label. Orders appear here once they are allocated or picked.")}</p> : (
          <Field label={t("Order")}><Select value={orderId} onValueChange={pick}><SelectTrigger><SelectValue placeholder={t("Choose an order")} /></SelectTrigger>
            <SelectContent>{open.map((o) => <SelectItem key={o.id} value={o.id}>{o.number} · {o.customer || "-"}</SelectItem>)}</SelectContent></Select></Field>
        )}
        {order && (
          <>
            <h3 className="text-xs font-semibold uppercase text-muted-foreground">{t("Deliver to")}</h3>
            <div className="grid gap-2 md:grid-cols-4">
              <Field label={t("Name")} required><Input value={to.name} onChange={(e) => upd({ name: e.target.value })} /></Field>
              <Field label={t("Company")}><Input value={to.company ?? ""} onChange={(e) => upd({ company: e.target.value })} /></Field>
              <Field label={t("Street")} required><Input value={to.street1} onChange={(e) => upd({ street1: e.target.value })} /></Field>
              <Field label={t("City")} required><Input value={to.city} onChange={(e) => upd({ city: e.target.value })} /></Field>
              <Field label={t("Postcode")} required><Input value={to.postalCode} onChange={(e) => upd({ postalCode: e.target.value })} /></Field>
              <Field label={t("Province")}><Input value={to.province ?? ""} maxLength={10} onChange={(e) => upd({ province: e.target.value })} /></Field>
              <Field label={t("Country (2 letters)")} required><Input value={to.country} maxLength={2} onChange={(e) => upd({ country: e.target.value.toUpperCase() })} /></Field>
              <Field label={t("Phone")}><Input value={to.phone ?? ""} onChange={(e) => upd({ phone: e.target.value })} /></Field>
            </div>
            <h3 className="text-xs font-semibold uppercase text-muted-foreground">{t("Cartons")}</h3>
            {cartons.map((c, i) => (
              <div key={i} className="space-y-2 rounded-md border p-2">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                  <Field label={t("Weight kg")}><Input inputMode="decimal" value={c.weight} onChange={(e) => setC(i, { weight: e.target.value })} /></Field>
                  <Field label={t("Length cm")}><Input inputMode="numeric" value={c.l} onChange={(e) => setC(i, { l: e.target.value })} /></Field>
                  <Field label={t("Width cm")}><Input inputMode="numeric" value={c.w} onChange={(e) => setC(i, { w: e.target.value })} /></Field>
                  <Field label={t("Height cm")}><Input inputMode="numeric" value={c.h} onChange={(e) => setC(i, { h: e.target.value })} /></Field>
                  {cartons.length > 1 && <Button size="sm" variant="ghost" className="self-end" onClick={() => setCartons((all) => all.filter((_, j) => j !== i))}>{t("Remove carton")}</Button>}
                </div>
                <div className="flex flex-wrap gap-3 text-xs">{order.lines.map((l) => (
                  <label key={l.productId} className="flex items-center gap-1">{l.sku} ({t("ordered")} {l.quantity})
                    <Input className="h-7 w-16" inputMode="numeric" aria-label={`${l.sku} ${t("in carton")} ${i + 1}`} value={c.qty[l.productId] ?? "0"} onChange={(e) => setC(i, { qty: { ...c.qty, [l.productId]: e.target.value } })} /></label>))}</div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setCartons((all) => [...all, { weight: "1", l: "30", w: "20", h: "15", qty: Object.fromEntries(order.lines.map((l) => [l.productId, "0"])) }])}>{t("Add carton")}</Button>
              <Button size="sm" disabled={busy || !allowed} title={allowed ? undefined : t("Needs the Operator role")} onClick={getRates}>{t("Get live prices")}</Button>
            </div>
          </>
        )}
        {results && results.map((r) => (
          <div key={r.accountId} className="space-y-1 rounded-md border p-2 text-sm">
            <span className="flex items-center gap-2"><CarrierLogo id={accounts.find((a) => a.id === r.accountId)?.catalogId ?? r.kind} name={r.carrier} size={24} /><strong>{r.carrier || t("Carrier")}</strong></span>
            {r.error && <p role="alert" className="text-destructive">{r.error}</p>}
            {r.rates.map((x) => (
              <div key={x.service} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1">
                <span>{x.serviceName}{x.transitDays != null && ` · ${x.transitDays} ${t("day(s)")}`}{x.estimated && <Badge tone="warning" className="ml-2">{t("From your price table")}</Badge>}</span>
                <span className="flex items-center gap-2"><span className="tabular">{x.cost.toFixed(2)} {x.currency}</span>
                  {x.needsServicePoint && !chosen[x.service]
                    ? <Button size="sm" variant="outline" disabled={busy || !allowed} onClick={() => findPoints(r.accountId, x.service, x.pointCarrier ?? "")}>{t("Find pickup points")}</Button>
                    : <Button size="sm" disabled={busy || !allowed} onClick={() => buy(r.accountId, x.service)}>{t("Buy label")}</Button>}</span>
                {x.needsServicePoint && (points[x.service]?.length ?? 0) > 0 && (
                  <div className="w-full">
                    <Select value={chosen[x.service] ?? ""} onValueChange={(v) => setChosen((c) => ({ ...c, [x.service]: v }))}>
                      <SelectTrigger aria-label={t("Pickup point")}><SelectValue placeholder={t("Choose a pickup point")} /></SelectTrigger>
                      <SelectContent>{points[x.service].map((p) => <SelectItem key={p.id} value={p.id}>{p.name} · {p.street}, {p.postalCode} {p.city}{p.distanceM != null && ` · ${(p.distanceM / 1000).toFixed(1)} km`}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t("Carrier shipments")}</h2>
        {ships.filter((s) => s.carrierAccountId).length === 0 ? <p className="text-sm text-muted-foreground">{t("No labels bought from a carrier yet.")}</p> : ships.filter((s) => s.carrierAccountId).map((s) => (
          <div key={s.id} className="space-y-2 rounded-lg border bg-surface p-3 text-sm shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2"><CarrierLogo id={accounts.find((a) => a.id === s.carrierAccountId)?.catalogId ?? accounts.find((a) => a.id === s.carrierAccountId)?.kind} name={s.carrier} size={24} /><strong>{s.number}</strong> · {s.orderNumber} · {s.carrier} {s.service} · {s.cost.toFixed(2)} {s.currency}
                <Badge tone={s.status === "voided" ? "neutral" : tone(s.trackingStatus)} className="ml-2">{s.status === "voided" ? t("voided") : s.trackingStatus.replace(/_/g, " ")}</Badge></span>
              <span className="text-xs text-muted-foreground">{formatDateTime(s.createdAt)}</span>
            </div>
            {s.cartons.map((c) => (
              <div key={c.tracking} className="flex flex-wrap items-center gap-3 text-xs">
                <span>{t("Carton")} {c.seq}</span>
                {c.trackingUrl ? <a className="font-mono underline" href={c.trackingUrl} target="_blank" rel="noopener noreferrer">{c.tracking}</a> : <span className="font-mono">{c.tracking}</span>}
                {s.status === "labelled" && (c.hasLabel || s.cartons[0]?.hasLabel) && <a className="underline" href={api.labelUrl(siteId, s.id, c.seq)} target="_blank" rel="noopener noreferrer">{t("Open label")}</a>}
              </div>
            ))}
            {s.status === "labelled" && <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => trackIt(s)}>{t("Refresh tracking")}</Button>
              <TrackingLinkButton siteId={siteId} shipmentId={s.id} number={s.number} />
              <Button size="sm" variant="outline" disabled={busy || !allowed} onClick={() => voidIt(s)}>{t("Void")}</Button>
            </div>}
          </div>
        ))}
      </section>
    </div>
  );
}
