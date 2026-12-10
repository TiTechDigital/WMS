"use client";

import * as React from "react";
import { ArrowRight, Building2, Network, Plus, RefreshCw, Truck } from "lucide-react";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import type { NetProduct, NetSite, NetSuggestion, SiteTransfer } from "@/lib/api-client";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Field } from "@/components/shared/form-field";
import { SkuPicker } from "@/components/shared/sku-picker";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDateTime, formatNumber } from "@/lib/format";
import { useLoad } from "./use-load";
import { switchTo } from "./company-switcher";
import { t as tr } from "@/lib/i18n";

const STATUS: Record<SiteTransfer["status"], { label: string; tone: BadgeTone }> = {
  requested: { label: "Requested", tone: "neutral" },
  in_transit: { label: "In transit", tone: "primary" },
  received: { label: "Received", tone: "success" },
  cancelled: { label: "Cancelled", tone: "danger" },
};
const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

export function NetworkView() {
  const { user } = useAuth();
  const [tab, setTab] = React.useState("sites");
  const [draft, setDraft] = React.useState<{ from?: string; to?: string; productId?: string; quantity?: number } | null>(null);
  const transfers = useLoad(() => api.siteTransfers(), API_MODE);
  if (!API_MODE) {
    return (
      <>
        <PageHeader title="Network" description="All your sites and companies in one place" />
        <EmptyState icon={Network} title={tr("Connect to the server to use this screen")} description={tr("Several sites and companies need the real backend; the demo data covers a single site.")} />
      </>
    );
  }
  const open = transfers.data?.transfers.filter((x) => x.status === "requested" || x.status === "in_transit").length ?? 0;
  return (
    <>
      <PageHeader
        title="Network"
        description="Every site you work in, side by side, with transfers between them and the other companies you work for"
        actions={<Button onClick={() => { setDraft({}); setTab("transfers"); }} data-testid="new-site-transfer"><Plus /> {tr("New transfer between sites")}</Button>}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="sites">{tr("Sites")}</TabsTrigger>
          <TabsTrigger value="stock">{tr("Stock by site")}</TabsTrigger>
          <TabsTrigger value="suggestions">{tr("Suggestions")}</TabsTrigger>
          <TabsTrigger value="transfers" data-testid="tab-site-transfers">{tr("Transfers between sites")}{open ? <Badge tone="primary" className="ml-1.5">{open}</Badge> : null}</TabsTrigger>
          <TabsTrigger value="companies">{tr("Companies")}</TabsTrigger>
        </TabsList>
        <TabsContent value="sites"><SitesTab /></TabsContent>
        <TabsContent value="stock"><StockTab /></TabsContent>
        <TabsContent value="suggestions"><SuggestionsTab onUse={(s) => { setDraft({ from: s.fromSiteId, to: s.toSiteId, productId: s.productId, quantity: s.quantity }); setTab("transfers"); }} /></TabsContent>
        <TabsContent value="transfers"><TransfersTab load={transfers} draft={draft} onDraft={setDraft} canShip={!!user} /></TabsContent>
        <TabsContent value="companies"><CompaniesTab /></TabsContent>
      </Tabs>
    </>
  );
}

function Loading({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft p-3 text-[13px] text-danger-text">{error}</p>;
  if (loading) return <p role="status" className="p-6 text-center text-[13px] text-muted-foreground">{tr("Loading…")}</p>;
  return null;
}

function SitesTab() {
  const { data, error, loading, reload } = useLoad(() => api.netSites());
  if (!data) return <Loading error={error} loading={loading} />;
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><Button variant="outline" size="sm" onClick={() => void reload()}><RefreshCw /> {tr("Refresh")}</Button></div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="site-cards">
        {data.sites.map((s: NetSite) => (
          <section key={s.id} className="rounded-lg border bg-surface p-4 shadow-card" aria-label={s.name}>
            <div className="flex items-start justify-between gap-2">
              <div><h3 className="text-[15px] font-semibold">{s.name}</h3><p className="font-mono text-2xs text-muted-foreground">{s.code}</p></div>
              {s.belowMin > 0 && <Badge tone="warning">{tr("{n} below minimum", { n: s.belowMin })}</Badge>}
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div><dt className="text-2xs text-muted-foreground">{tr("SKUs")}</dt><dd className="text-base font-semibold">{formatNumber(s.skus)}</dd></div>
              <div><dt className="text-2xs text-muted-foreground">{tr("Units")}</dt><dd className="text-base font-semibold">{formatNumber(s.units)}</dd></div>
              <div><dt className="text-2xs text-muted-foreground">{tr("Reserved")}</dt><dd className="text-base font-semibold">{formatNumber(s.reserved)}</dd></div>
            </dl>
            <div className="mt-3" aria-label={tr("Space used")}>
              <div className="flex justify-between text-2xs text-muted-foreground"><span>{tr("Space used")}</span><span>{s.capacity ? `${pct(s.units, s.capacity)}%` : "–"}</span></div>
              <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct(s.units, s.capacity)}%` }} /></div>
            </div>
            <ul className="mt-3 space-y-1 text-[13px]">
              <li className="flex justify-between"><span>{tr("Open orders")}</span><b>{s.openOrders}</b></li>
              <li className="flex justify-between"><span>{tr("Open receipts")}</span><b>{s.openInbound}</b></li>
              <li className="flex justify-between"><span>{tr("On hold")}</span><b>{formatNumber(s.held)}</b></li>
              <li className="flex justify-between"><span>{tr("Coming from other sites")}</span><b>{formatNumber(s.incoming)}</b></li>
              <li className="flex justify-between"><span>{tr("On its way to other sites")}</span><b>{formatNumber(s.outgoing)}</b></li>
              {s.toShip > 0 && <li className="flex justify-between text-warning-text"><span>{tr("Transfers waiting to ship")}</span><b>{s.toShip}</b></li>}
              {s.value !== null && <li className="flex justify-between"><span>{tr("Stock value")}</span><b>{formatNumber(Math.round(s.value))}</b></li>}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function StockTab() {
  const [q, setQ] = React.useState("");
  const [applied, setApplied] = React.useState("");
  const { data, error, loading } = useLoad(() => api.netStock(applied), true);
  React.useEffect(() => { const id = setTimeout(() => setApplied(q), 300); return () => clearTimeout(id); }, [q]);
  return (
    <div className="space-y-3">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search SKU or name")} aria-label={tr("Search SKU or name")} className="max-w-xs" />
      {!data ? <Loading error={error} loading={loading} /> : data.products.length === 0 ? <EmptyState icon={Network} title={tr("No stock found")} /> : (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <table className="w-full text-[13px]" data-testid="network-stock">
            <thead className="border-b bg-muted/50 text-left text-2xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">{tr("SKU")}</th><th className="px-3 py-2">{tr("Product")}</th>
                {data.sites.map((s) => <th key={s.id} className="px-3 py-2 text-right">{s.code}</th>)}
                <th className="px-3 py-2 text-right">{tr("Total")}</th><th className="px-3 py-2 text-right">{tr("Minimum")}</th></tr>
            </thead>
            <tbody>
              {data.products.map((p: NetProduct) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="px-3 py-2 font-mono text-xs">{p.sku}</td><td className="px-3 py-2">{p.name}</td>
                  {p.sites.map((c) => {
                    const low = p.minStock > 0 && c.onHand + c.inTransitIn < p.minStock;
                    return (
                      <td key={c.siteId} className={`px-3 py-2 text-right ${low ? "font-semibold text-warning-text" : ""}`} title={tr("{free} available, {held} on hold, {transit} on its way", { free: c.free, held: c.held, transit: c.inTransitIn })}>
                        {formatNumber(c.onHand)}{c.inTransitIn > 0 && <span className="text-2xs text-primary-text"> +{c.inTransitIn}</span>}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right font-semibold">{formatNumber(p.total)}</td>
                  <td className="px-3 py-2 text-right text-muted-foreground">{p.minStock || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SuggestionsTab({ onUse }: { onUse: (s: NetSuggestion) => void }) {
  const { data, error, loading } = useLoad(() => api.netSuggestions());
  const sites = useLoad(() => api.netSites());
  const code = (id: string) => sites.data?.sites.find((s) => s.id === id)?.code ?? "";
  if (!data) return <Loading error={error} loading={loading} />;
  if (!data.suggestions.length) return <EmptyState icon={Network} title={tr("Nothing to rebalance")} description={tr("No site is below a product's minimum while another has spare stock.")} />;
  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      <table className="w-full text-[13px]" data-testid="suggestions">
        <thead className="border-b bg-muted/50 text-left text-2xs uppercase text-muted-foreground"><tr><th className="px-3 py-2">{tr("SKU")}</th><th className="px-3 py-2">{tr("Move")}</th><th className="px-3 py-2 text-right">{tr("Units")}</th><th className="px-3 py-2" /></tr></thead>
        <tbody>
          {data.suggestions.map((s) => (
            <tr key={`${s.productId}${s.fromSiteId}${s.toSiteId}`} className="border-b last:border-0">
              <td className="px-3 py-2"><span className="font-mono text-xs">{s.sku}</span> <span className="text-muted-foreground">{s.name}</span></td>
              <td className="px-3 py-2"><span className="inline-flex items-center gap-1.5">{code(s.fromSiteId)} <ArrowRight className="size-3.5" aria-hidden /> {code(s.toSiteId)}</span></td>
              <td className="px-3 py-2 text-right font-semibold">{formatNumber(s.quantity)}</td>
              <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => onUse(s)}>{tr("Create transfer")}</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Draft = { from?: string; to?: string; productId?: string; quantity?: number } | null;

function TransfersTab({ load, draft, onDraft }: { load: ReturnType<typeof useLoad<{ transfers: SiteTransfer[] }>>; draft: Draft; onDraft: (d: Draft) => void; canShip: boolean }) {
  const { data, error, loading, reload } = load;
  const [shipping, setShipping] = React.useState<SiteTransfer | null>(null);
  const [receiving, setReceiving] = React.useState<SiteTransfer | null>(null);
  const [filter, setFilter] = React.useState("open");
  const { confirm, dialog } = useConfirm();
  const { can } = useAuth();
  // apiSession.siteIds is module state: recompute when the loaded network data changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mySites = React.useMemo(() => new Set(Array.from(apiSession.siteIds.values())), [data]);
  if (!data) return <Loading error={error} loading={loading} />;
  const rows = data.transfers.filter((t) => (filter === "open" ? t.status === "requested" || t.status === "in_transit" : filter === "all" || t.status === filter));
  const cancel = (t: SiteTransfer) => confirm({
    title: tr("Cancel {id}?", { id: t.number }), tone: "danger", confirmLabel: tr("Cancel transfer"),
    description: t.status === "in_transit" ? tr("The stock on its way goes back to the shelves it was taken from.") : tr("Nothing has moved yet."),
    onConfirm: async () => { try { await api.cancelSiteTransfer(t.id); toast.success(tr("{id} cancelled", { id: t.number })); await reload(); await apiSession.refresh(); } catch (e) { toast.error((e as Error).message); } },
  });
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger className="w-44" aria-label={tr("Show")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="open">{tr("Open")}</SelectItem><SelectItem value="all">{tr("All")}</SelectItem>
            <SelectItem value="received">{tr("Received")}</SelectItem><SelectItem value="cancelled">{tr("Cancelled")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {rows.length === 0 ? <EmptyState icon={Truck} title={tr("No transfers between sites")} description={tr("Create one to send stock from one of your sites to another.")} /> : (
        <ul className="space-y-3" data-testid="site-transfers">
          {rows.map((t) => {
            const fromMine = mySites.has(t.fromSiteId), toMine = mySites.has(t.toSiteId);
            return (
              <li key={t.id} className="rounded-lg border bg-surface p-4 shadow-card">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold">{t.number}</span>
                  <Badge tone={STATUS[t.status].tone}>{tr(STATUS[t.status].label)}</Badge>
                  <span className="inline-flex items-center gap-1.5 text-[13px]">{t.fromCode} <ArrowRight className="size-3.5" aria-hidden /> {t.toCode}</span>
                  <span className="ml-auto text-2xs text-muted-foreground">{formatDateTime(t.createdAt)}{t.requestedBy ? ` · ${t.requestedBy}` : ""}</span>
                </div>
                {t.reason && <p className="mt-1 text-[13px] text-muted-foreground">{t.reason}</p>}
                <table className="mt-2 w-full text-[13px]">
                  <thead className="text-left text-2xs uppercase text-muted-foreground"><tr><th className="py-1">{tr("SKU")}</th><th className="py-1 text-right">{tr("Requested")}</th><th className="py-1 text-right">{tr("Shipped")}</th><th className="py-1 text-right">{tr("Received")}</th><th className="py-1 text-right">{tr("Damaged")}</th><th className="py-1 text-right">{tr("Missing")}</th></tr></thead>
                  <tbody>
                    {t.lines.map((l) => (
                      <tr key={l.id} className="border-t">
                        <td className="py-1"><span className="font-mono text-xs">{l.sku}</span> <span className="text-muted-foreground">{l.name}</span></td>
                        <td className="py-1 text-right">{l.quantity}</td><td className="py-1 text-right">{l.shipped || "–"}</td>
                        <td className="py-1 text-right">{t.status === "received" ? l.received : "–"}</td>
                        <td className="py-1 text-right">{t.status === "received" ? l.damaged : "–"}</td>
                        <td className={`py-1 text-right ${l.missing ? "font-semibold text-danger-text" : ""}`}>{t.status === "received" ? l.missing : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(t.carrier || t.tracking) && <p className="mt-1 text-2xs text-muted-foreground">{[t.carrier, t.tracking].filter(Boolean).join(" · ")}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.status === "requested" && fromMine && can("transfer.create") && <Button size="sm" onClick={() => setShipping(t)} data-testid={`ship-${t.number}`}><Truck /> {tr("Ship")}</Button>}
                  {t.status === "in_transit" && toMine && can("inbound.receive") && <Button size="sm" onClick={() => setReceiving(t)} data-testid={`receive-${t.number}`}>{tr("Receive")}</Button>}
                  {(t.status === "requested" || t.status === "in_transit") && fromMine && can("transfer.create") && <Button size="sm" variant="outline" onClick={() => cancel(t)}>{tr("Cancel")}</Button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <NewTransferDialog draft={draft} onClose={() => onDraft(null)} onDone={async () => { onDraft(null); await reload(); }} />
      <ShipDialog t={shipping} onClose={() => setShipping(null)} onDone={async () => { setShipping(null); await reload(); await apiSession.refresh(); }} />
      <ReceiveDialog t={receiving} onClose={() => setReceiving(null)} onDone={async () => { setReceiving(null); await reload(); await apiSession.refresh(); }} />
      {dialog}
    </div>
  );
}

function NewTransferDialog({ draft, onClose, onDone }: { draft: Draft; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { products } = useWms();
  const dests = useLoad(() => api.siteTransferDestinations(), !!draft);
  const mine = Array.from(apiSession.siteIds.entries()).map(([code, id]) => ({ code, id }));
  const [from, setFrom] = React.useState(""), [to, setTo] = React.useState(""), [reason, setReason] = React.useState("");
  const [lines, setLines] = React.useState<{ productId: string; quantity: number }[]>([{ productId: "", quantity: 1 }]);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (!draft) return;
    setFrom(draft.from ?? (mine.length === 1 ? mine[0].id : "")); setTo(draft.to ?? ""); setReason("");
    setLines([{ productId: draft.productId ?? "", quantity: draft.quantity ?? 1 }]);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = from && to && from !== to && lines.length > 0 && lines.every((l) => l.productId && Number.isInteger(l.quantity) && l.quantity > 0);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.createSiteTransfer({ fromSiteId: from, toSiteId: to, reason, lines });
      toast.success(tr("{id} requested", { id: r.number }));
      await onDone();
    } catch (e) { toast.error(tr("The server refused the change"), { description: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!draft} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader><DialogTitle>{tr("New transfer between sites")}</DialogTitle><DialogDescription>{tr("Stock leaves the source when it is shipped and enters the destination when it is received.")}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("From site")} required>
              <Select value={from} onValueChange={setFrom}><SelectTrigger aria-label={tr("From site")}><SelectValue placeholder={tr("Select site")} /></SelectTrigger>
                <SelectContent>{mine.map((s) => <SelectItem key={s.id} value={s.id}>{s.code}</SelectItem>)}</SelectContent></Select>
            </Field>
            <Field label={tr("To site")} required>
              <Select value={to} onValueChange={setTo}><SelectTrigger aria-label={tr("To site")}><SelectValue placeholder={tr("Select site")} /></SelectTrigger>
                <SelectContent>{(dests.data?.sites ?? []).filter((s) => s.id !== from).map((s) => <SelectItem key={s.id} value={s.id}>{s.code} · {s.name}</SelectItem>)}</SelectContent></Select>
            </Field>
          </div>
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
                <Field label={i === 0 ? tr("Product") : tr("Product {n}", { n: i + 1 })}><SkuPicker products={products} value={l.productId} onChange={(p) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: p.id } : x)))} /></Field>
                <Field label={tr("Quantity")}><Input type="number" min={1} value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: Number(e.target.value) } : x)))} /></Field>
                <Button variant="ghost" size="sm" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>{tr("Remove")}</Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines([...lines, { productId: "", quantity: 1 }])}><Plus /> {tr("Add product")}</Button>
          </div>
          <Field label={tr("Reason")}><Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button><Button disabled={!ok || busy} onClick={() => void save()} data-testid="save-site-transfer">{tr("Request transfer")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShipDialog({ t, onClose, onDone }: { t: SiteTransfer | null; onClose: () => void; onDone: () => void | Promise<void> }) {
  const [carrier, setCarrier] = React.useState(""), [tracking, setTracking] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const key = React.useRef<string>("");
  React.useEffect(() => { if (t) { setCarrier(t.carrier); setTracking(t.tracking); key.current = api.newKey(); } }, [t]);
  const go = async () => {
    if (!t) return;
    setBusy(true);
    try {
      const r = await api.shipSiteTransfer(t.id, { carrier, tracking }, key.current);
      if ((r as { queued?: boolean }).queued) toast.warning(tr("Saved on this device"), { description: tr("There is no connection. It will be sent when the network is back.") });
      else toast.success(tr("{id} shipped", { id: t.number }));
      await onDone();
    }
    catch (e) { toast.error(tr("The server refused the change"), { description: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!t} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <DialogHeader><DialogTitle>{tr("Ship {id}", { id: t?.number ?? "" })}</DialogTitle><DialogDescription>{tr("Earliest-expiry stock is taken, never held or reserved units. Lots and expiry dates travel with it.")}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={tr("Carrier")}><Input value={carrier} maxLength={80} onChange={(e) => setCarrier(e.target.value)} /></Field>
          <Field label={tr("Tracking or waybill")}><Input value={tracking} maxLength={80} onChange={(e) => setTracking(e.target.value)} /></Field>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button><Button disabled={busy} onClick={() => void go()}>{tr("Ship")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({ t, onClose, onDone }: { t: SiteTransfer | null; onClose: () => void; onDone: () => void | Promise<void> }) {
  const places = t ? (apiSession.locationIds.get(t.toCode) ?? []).filter((l) => l.type !== "dock") : [];
  const [rows, setRows] = React.useState<Record<string, { received: number; damaged: number; locationId: string }>>({});
  const [busy, setBusy] = React.useState(false);
  const key = React.useRef<string>("");
  React.useEffect(() => {
    if (!t) return;
    key.current = api.newKey();
    setRows(Object.fromEntries(t.lines.map((l) => [l.id, { received: l.shipped, damaged: 0, locationId: places[0]?.id ?? "" }])));
  }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t) return <Dialog open={false} onOpenChange={onClose}><DialogContent size="lg" /></Dialog>;
  const bad = t.lines.some((l) => { const r = rows[l.id]; return !r || r.received + r.damaged > l.shipped || (r.received > 0 && !r.locationId); });
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.receiveSiteTransfer(t.id, t.lines.map((l) => ({ lineId: l.id, locationId: rows[l.id].received > 0 ? rows[l.id].locationId : undefined, received: rows[l.id].received, damaged: rows[l.id].damaged })), key.current);
      if ((r as { queued?: boolean }).queued) { toast.warning(tr("Saved on this device"), { description: tr("There is no connection. It will be sent when the network is back.") }); await onDone(); return; }
      toast.success(tr("{id} received", { id: t.number }), { description: r.missing || r.damaged ? tr("{missing} missing, {damaged} damaged: recorded on the transfer.", { missing: r.missing, damaged: r.damaged }) : undefined });
      await onDone();
    } catch (e) { toast.error(tr("The server refused the change"), { description: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader><DialogTitle>{tr("Receive {id}", { id: t.number })}</DialogTitle><DialogDescription>{tr("Count what arrived. Anything short or damaged is recorded as a difference on the transfer.")}</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          {t.lines.map((l) => {
            const r = rows[l.id] ?? { received: 0, damaged: 0, locationId: "" };
            const set = (patch: Partial<typeof r>) => setRows({ ...rows, [l.id]: { ...r, ...patch } });
            return (
              <div key={l.id} className="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_6rem_6rem_12rem]">
                <div><div className="font-mono text-xs">{l.sku}</div><div className="text-2xs text-muted-foreground">{l.name} · {tr("{n} shipped", { n: l.shipped })}</div></div>
                <Field label={tr("Received")}><Input type="number" min={0} max={l.shipped} value={r.received} onChange={(e) => set({ received: Number(e.target.value) })} aria-label={tr("Received {sku}", { sku: l.sku })} /></Field>
                <Field label={tr("Damaged")}><Input type="number" min={0} max={l.shipped} value={r.damaged} onChange={(e) => set({ damaged: Number(e.target.value) })} aria-label={tr("Damaged {sku}", { sku: l.sku })} /></Field>
                <Field label={tr("Put in")}>
                  <Select value={r.locationId} onValueChange={(v) => set({ locationId: v })}><SelectTrigger aria-label={tr("Location for {sku}", { sku: l.sku })}><SelectValue placeholder={tr("Location")} /></SelectTrigger>
                    <SelectContent>{places.map((p) => <SelectItem key={p.id} value={p.id}>{p.code}</SelectItem>)}</SelectContent></Select>
                </Field>
              </div>
            );
          })}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button><Button disabled={bad || busy} onClick={() => void go()} data-testid="confirm-receive">{tr("Book in")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CompaniesTab() {
  const { data, error, loading } = useLoad(() => api.netCompanies());
  if (!data) return <Loading error={error} loading={loading} />;
  if (data.companies.length < 2) return <EmptyState icon={Building2} title={tr("Only this company is linked")} description={tr("Link your other companies from the menu under your name (My companies) to see them side by side here.")} />;
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="company-cards">
      {data.companies.map((c) => (
        <section key={c.userId} className="rounded-lg border bg-surface p-4 shadow-card" aria-label={c.company || c.slug}>
          <div className="flex items-start justify-between gap-2">
            <div><h3 className="text-[15px] font-semibold">{c.company || c.slug}</h3><p className="text-2xs text-muted-foreground">{c.slug} · {c.role}</p></div>
            {c.current ? <Badge tone="success">{tr("Current")}</Badge> : <Button size="sm" onClick={() => void switchTo(c.userId)}>{tr("Open")}</Button>}
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div><dt className="text-2xs text-muted-foreground">{tr("Sites")}</dt><dd className="text-base font-semibold">{c.sites}</dd></div>
            <div><dt className="text-2xs text-muted-foreground">{tr("SKUs")}</dt><dd className="text-base font-semibold">{formatNumber(c.skus)}</dd></div>
            <div><dt className="text-2xs text-muted-foreground">{tr("Units")}</dt><dd className="text-base font-semibold">{formatNumber(c.units)}</dd></div>
          </dl>
          <ul className="mt-3 space-y-1 text-[13px]">
            <li className="flex justify-between"><span>{tr("Open orders")}</span><b>{c.openOrders}</b></li>
            <li className="flex justify-between"><span>{tr("Open receipts")}</span><b>{c.openInbound}</b></li>
            <li className="flex justify-between"><span>{tr("Below minimum")}</span><b className={c.belowMin ? "text-warning-text" : ""}>{c.belowMin}</b></li>
            <li className="flex justify-between"><span>{tr("In transit between sites")}</span><b>{formatNumber(c.inTransit)}</b></li>
            {c.value !== null && <li className="flex justify-between"><span>{tr("Stock value")}</span><b>{formatNumber(Math.round(c.value))}</b></li>}
          </ul>
        </section>
      ))}
    </div>
  );
}
