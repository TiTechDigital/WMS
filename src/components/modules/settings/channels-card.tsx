"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import type { CarrierKind, ChannelAccount, ChannelIssue } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { CHANNEL_GUIDES } from "@/lib/domain/channel-guides";
import { t } from "@/lib/i18n";

const logo = (kind: string) => <img src={`/channels/${kind}.svg`} alt="" aria-hidden width={32} height={32} className="shrink-0 rounded-md" />; // eslint-disable-line @next/next/no-img-element

/** Settings card where an Admin connects a shop (Shopify, WooCommerce, Amazon, eBay): its paid orders come in by themselves and the available stock goes back out. */
export function ChannelsCard() {
  const [kinds, setKinds] = useState<CarrierKind[]>([]);
  const [accounts, setAccounts] = useState<ChannelAccount[]>([]);
  const [issues, setIssues] = useState<ChannelIssue[]>([]);
  const [sites, setSites] = useState<{ id: string; code: string; name: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ChannelAccount | null>(null);
  const [kind, setKind] = useState("shopify");
  const [name, setName] = useState("");
  const [siteId, setSiteId] = useState("");
  const [customer, setCustomer] = useState("");
  const [active, setActive] = useState(true);
  const [syncOrders, setSyncOrders] = useState(true);
  const [syncStock, setSyncStock] = useState(false);
  const [sandbox, setSandbox] = useState(false);
  const [backfill, setBackfill] = useState("0");
  const [values, setValues] = useState<Record<string, string>>({});
  const fail = (e: unknown) => toast.error((e as Error).message);
  const load = useCallback(async () => {
    const [k, a, i, s] = await Promise.all([api.channelKinds(), api.channelAccounts(), api.channelIssues(), api.sites()]);
    setKinds(k.kinds); setAccounts(a.accounts); setIssues(i.issues); setSites(s.sites);
  }, []);
  useEffect(() => { void load().catch(fail); }, [load]);
  const def = kinds.find((k) => k.kind === kind);

  function openFor(a: ChannelAccount | null) {
    setEditing(a);
    setKind(a?.kind ?? "shopify"); setName(a?.name ?? ""); setSiteId(a?.siteId ?? sites[0]?.id ?? ""); setCustomer(a?.customer ?? ""); setActive(a?.active ?? true);
    setSyncOrders(a?.syncOrders ?? true); setSyncStock(a?.syncStock ?? false); setSandbox(a?.sandbox ?? false); setBackfill("0");
    setValues(Object.fromEntries(Object.entries(a?.config ?? {}).filter(([, v]) => typeof v !== "object").map(([k, v]) => [k, String(v)])));
    setOpen(true);
  }
  async function save() {
    setBusy(true);
    try {
      const config: Record<string, unknown> = {};
      const credentials: Record<string, string> = {};
      for (const f of def?.fields ?? []) { const v = (values[f.key] ?? "").trim(); if (f.secret) { if (v) credentials[f.key] = v; } else if (v) config[f.key] = v; }
      await api.saveChannelAccount(editing?.id ?? null, { kind, name: name.trim() || def?.label || kind, siteId, customer: customer.trim(), active, syncOrders, syncStock, sandbox, backfillDays: editing ? undefined : Math.max(0, Math.min(30, Number(backfill) || 0)), config, credentials });
      toast.success(t("Sales channel saved"));
      setOpen(false);
      await load();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function run(label: () => Promise<void>) { setBusy(true); try { await label(); } catch (e) { fail(e); } finally { setBusy(false); } }
  const when = (v: string | null) => (v ? formatDateTime(v) : t("never"));

  return (
    <Card>
      <CardHeader title={t("Sales channels")} description={t("Connect Shopify, WooCommerce, Amazon or eBay. Paid orders come into Stokka by themselves every few minutes, and the stock you have available goes back to the shop.")}
        actions={<Button size="sm" onClick={() => openFor(null)}>{t("Connect a shop")}</Button>} />
      <CardContent className="space-y-2">
        {accounts.length === 0 && <p className="text-sm text-muted-foreground">{t("No shop connected yet.")}</p>}
        {accounts.map((a) => (
          <div key={a.id} className="space-y-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2">
                {logo(a.kind)}<strong>{a.name}</strong>
                {a.syncOrders && <Badge tone="success">{t("Orders in")}</Badge>}
                {a.syncStock && <Badge tone="success">{t("Stock out")}</Badge>}
                {!a.active && <Badge tone="neutral">{t("Off")}</Badge>}
                {a.sandbox && <Badge tone="warning">{t("Test mode")}</Badge>}
                {a.waiting > 0 && <Badge tone="warning">{a.waiting} {t("orders waiting")}</Badge>}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { const r = await api.syncChannelAccount(a.id); (r.error ? toast.error : toast.success)(r.error ?? `${t("Orders in")}: ${r.imported} · ${t("Stock out")}: ${r.stockSent}`); await load(); })}>{t("Sync now")}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => { const r = await api.testChannelAccount(a.id); (r.ok ? toast.success : toast.error)(r.message); })}>{t("Test connection")}</Button>
                <Button size="sm" variant="ghost" onClick={() => openFor(a)}>{t("Edit")}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => { if (!window.confirm(t("Remove this shop? Orders already imported stay."))) return; await api.deleteChannelAccount(a.id); await load(); })}>{t("Remove")}</Button>
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{a.imported} {t("orders imported")} · {t("Last order check")}: {when(a.lastOrderSyncAt)}{a.syncStock ? ` · ${t("Last stock update")}: ${when(a.lastStockSyncAt)}` : ""}</p>
            {a.lastError && <p className="text-xs text-danger">{a.lastError}</p>}
          </div>
        ))}
        {issues.length > 0 && (
          <div className="space-y-1 pt-2">
            <h3 className="text-sm font-semibold">{t("Orders that could not come in yet")}</h3>
            {issues.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 p-2 text-xs">
                <span><strong>{i.channel} · {i.number}</strong> — {i.message}</span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(async () => { await api.dismissChannelIssue(i.id); await load(); })}>{t("Dismiss")}</Button>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{t("They are tried again at every check, so adding the missing product is enough.")}</p>
          </div>
        )}
      </CardContent>
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{editing ? t("Edit sales channel") : t("Connect a shop")}</DialogTitle>
            <DialogDescription>{t("Keys are stored encrypted and are never shown again. Leave a key blank to keep the saved one.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="max-h-[70vh] space-y-3 overflow-y-auto">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label={t("Channel")} required>
                <Select value={kind} onValueChange={(v) => { setKind(v); if (!name) setName(""); }} disabled={!!editing}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{kinds.map((k) => <SelectItem key={k.kind} value={k.kind}>{k.label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t("Name shown in Stokka")} required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={def?.label} /></Field>
              <Field label={t("Warehouse")} required hint={t("Orders go to this warehouse, and its stock is what the shop shows.")}>
                <Select value={siteId} onValueChange={setSiteId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t("Client name (optional)")} hint={t("For a shop that belongs to one of your clients. Only that client's products are matched and sent.")}><Input value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={120} /></Field>
            </div>
            {CHANNEL_GUIDES[kind] && (
              <details className="rounded-md border bg-subtle px-3 py-2 text-sm">
                <summary className="cursor-pointer font-medium">{t(CHANNEL_GUIDES[kind].title)}</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">{CHANNEL_GUIDES[kind].steps.map((x) => <li key={x}>{t(x)}</li>)}</ol>
                {CHANNEL_GUIDES[kind].note && <p className="mt-2 text-xs text-muted-foreground">{t(CHANNEL_GUIDES[kind].note!)}</p>}
              </details>
            )}
            {def?.fields.length ? <div className="grid gap-3 md:grid-cols-2">{def.fields.map((f) => (
              <Field key={f.key} label={f.label} required={f.required} hint={f.help}>
                <Input type={f.secret ? "password" : "text"} autoComplete="off" value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  placeholder={f.secret && editing?.secretKeys.includes(f.key) ? t("Saved. Type to replace.") : f.placeholder} />
              </Field>))}</div> : null}
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2"><Switch checked={syncOrders} onCheckedChange={setSyncOrders} />{t("Bring paid orders into Stokka")}</label>
              <label className="flex items-center gap-2"><Switch checked={syncStock} onCheckedChange={setSyncStock} />{t("Send available stock to the shop")}</label>
              {syncStock && <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{t("This replaces the stock number in the shop with what Stokka has available (on hand minus reserved). Only products with the same SKU in both places are updated.")}</p>}
              {(kind === "amazon" || kind === "ebay") && <label className="flex items-center gap-2"><Switch checked={sandbox} onCheckedChange={setSandbox} />{t("Test mode (use the sandbox)")}</label>}
              <label className="flex items-center gap-2"><Switch checked={active} onCheckedChange={setActive} />{t("Switched on")}</label>
              {!editing && <Field label={t("Also bring in orders from the last days")} hint={t("0 means only new orders from now on. Up to 30.")}><Input inputMode="numeric" value={backfill} onChange={(e) => setBackfill(e.target.value)} className="w-24" /></Field>}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("Cancel")}</Button>
            <Button disabled={busy || !siteId} onClick={save}>{t("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
