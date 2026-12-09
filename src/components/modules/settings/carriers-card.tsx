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
import type { CarrierAccount, CarrierAddress, CarrierKind } from "@/lib/api-client";
import { CarrierLogo } from "@/components/shared/carrier-logo";
import { CARRIER_CATALOG, type CatalogCarrier } from "@/lib/domain/carrier-catalog";
import { t } from "@/lib/i18n";

interface Service { code: string; name: string; transitDays: string; baseFee: string; perKg: string; maxWeightKg: string; countries: string }
const blankSender: CarrierAddress = { name: "", street1: "", city: "", postalCode: "", country: "IT" };
const blankService = (): Service => ({ code: "", name: "", transitDays: "2", baseFee: "0", perKg: "0", maxWeightKg: "", countries: "" });
const toService = (s: Record<string, unknown>): Service => ({ code: String(s.code ?? ""), name: String(s.name ?? ""), transitDays: String(s.transitDays ?? 2), baseFee: String(s.baseFee ?? 0), perKg: String(s.perKg ?? 0), maxWeightKg: s.maxWeightKg == null ? "" : String(s.maxWeightKg), countries: Array.isArray(s.countries) ? s.countries.join(",") : "" });

/** Settings card where an Admin connects the company's own carrier contracts (GLS, BRT, DHL, UPS) or adds a custom carrier with a price table. */
export function CarriersCard() {
  const [kinds, setKinds] = useState<CarrierKind[]>([]);
  const [accounts, setAccounts] = useState<CarrierAccount[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<CarrierAccount | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [catalogId, setCatalogId] = useState<string | undefined>(undefined);
  const [kind, setKind] = useState("custom");
  const [name, setName] = useState("");
  const [testMode, setTestMode] = useState(true);
  const [active, setActive] = useState(true);
  const [sender, setSender] = useState<CarrierAddress>(blankSender);
  const [values, setValues] = useState<Record<string, string>>({});
  const [services, setServices] = useState<Service[]>([blankService()]);
  const [result, setResult] = useState<string | null>(null);
  const fail = (e: unknown) => toast.error((e as Error).message);
  const load = useCallback(async () => { const [k, a] = await Promise.all([api.carrierKinds(), api.carrierAccounts()]); setKinds(k.kinds); setAccounts(a.accounts); window.dispatchEvent(new Event("wms:carriers-changed")); }, []);
  useEffect(() => { void load().catch(fail); }, [load]);
  const def = kinds.find((k) => k.kind === kind);

  function openFor(a: CarrierAccount | null, entry?: CatalogCarrier) {
    setEditing(a); setResult(null); setPickerOpen(false);
    setCatalogId(a ? a.catalogId ?? undefined : entry?.id);
    setKind(a?.kind ?? entry?.integration ?? "custom"); setName(a?.name ?? entry?.name ?? ""); setTestMode(a?.testMode ?? true); setActive(a?.active ?? true);
    setSender(a?.config.sender ?? blankSender);
    const cfg = a?.config ?? {};
    setValues({ ...(!a && entry?.track && !entry.integration ? { trackingUrlTemplate: entry.track } : {}), ...Object.fromEntries(Object.entries(cfg).filter(([k, v]) => k !== "sender" && k !== "services" && typeof v !== "object").map(([k, v]) => [k, String(v)])) });
    setServices(Array.isArray(cfg.services) && cfg.services.length ? (cfg.services as Record<string, unknown>[]).map(toService) : [blankService()]);
    setOpen(true);
  }
  async function save() {
    setBusy(true);
    try {
      const config: Record<string, unknown> = {};
      const credentials: Record<string, string> = {};
      for (const f of def?.fields ?? []) { const v = (values[f.key] ?? "").trim(); if (f.secret) { if (v) credentials[f.key] = v; } else if (v) config[f.key] = v; }
      if (kind === "custom") config.services = services.filter((s) => s.code.trim()).map((s) => ({ code: s.code.trim(), name: s.name.trim() || s.code.trim(), transitDays: Number(s.transitDays) || 0, baseFee: Number(s.baseFee) || 0, perKg: Number(s.perKg) || 0,
        ...(s.maxWeightKg.trim() ? { maxWeightKg: Number(s.maxWeightKg) } : {}), ...(s.countries.trim() ? { countries: s.countries.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean) } : {}) }));
      const saved = await api.saveCarrierAccount(editing?.id ?? null, { kind, catalogId, name: name.trim(), active, testMode, sender: { ...sender, country: sender.country.toUpperCase() }, config, credentials });
      toast.success(saved.reviewStatus === "pending" ? t("Sent for review. It connects automatically once Stokka approves it.") : t("Carrier saved"));
      setOpen(false);
      await load();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function test(a: CarrierAccount) {
    setBusy(true);
    try { const r = await api.testCarrierAccount(a.id); (r.ok ? toast.success : toast.error)(r.message); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  const upd = (patch: Partial<CarrierAddress>) => setSender((s) => ({ ...s, ...patch }));
  const setSvc = (i: number, patch: Partial<Service>) => setServices((all) => all.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <Card>
      <CardHeader title={t("Carriers")} description={t("Connect your own GLS, BRT, DHL or UPS contract, or add any other carrier with its own price table. Prices, labels and tracking then come straight into Shipping.")}
        actions={<Button size="sm" onClick={() => { setSearch(""); setPickerOpen(true); }}>{t("Add carrier")}</Button>} />
      <CardContent className="space-y-2">
        {accounts.length === 0 && <p className="text-sm text-muted-foreground">{t("No carrier connected yet.")}</p>}
        {accounts.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <CarrierLogo id={a.catalogId ?? a.kind} name={a.name} />
              <strong>{a.name}</strong><Badge tone="neutral">{a.kind === "custom" ? t("Custom connection") : a.kind === "stokka" ? t("Billed by Stokka") : t("Direct connection")}</Badge>
              {a.kind !== "custom" && a.kind !== "stokka" && <Badge tone={a.testMode ? "warning" : "success"}>{a.testMode ? t("Test mode") : t("Live")}</Badge>}
              {a.kind === "custom" && a.reviewStatus === "pending" && <Badge tone="warning">{t("Waiting for Stokka's review")}</Badge>}
              {a.kind === "custom" && a.reviewStatus === "approved" && <Badge tone="success">{t("Approved")}</Badge>}
              {a.kind === "custom" && a.reviewStatus === "rejected" && <Badge tone="danger">{t("Rejected")}</Badge>}
              {a.reviewStatus === "approved" && !a.active && <Badge tone="neutral">{t("Off")}</Badge>}
              {a.reviewNote && a.reviewStatus === "rejected" && <span className="basis-full text-xs text-muted-foreground">{t("Reviewer's note:")} {a.reviewNote}</span>}
            </span>
            <span className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => test(a)}>{t("Test connection")}</Button>
              <Button size="sm" variant="ghost" onClick={() => openFor(a)}>{t("Edit")}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={async () => {
                if (!window.confirm(t("Remove this carrier?"))) return;
                setBusy(true);
                try { await api.deleteCarrierAccount(a.id); await load(); } catch (e) { fail(e); } finally { setBusy(false); }
              }}>{t("Remove")}</Button>
            </span>
          </div>
        ))}
      </CardContent>
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{editing ? t("Edit carrier") : t("Add carrier")}</DialogTitle>
            <DialogDescription>{t("Passwords are stored encrypted and are never shown again. Leave a password blank to keep the saved one.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="max-h-[70vh] space-y-3 overflow-y-auto">
            {kind === "stokka" && <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{t("Stokka Shipping needs no keys. You pay Stokka for each label, at the prices shown in Stokka Shipping prices. Enter your sender address and switch it on.")}</p>}
            {kind === "custom" && <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{t("Custom connections are checked by Stokka before they go live. You will see the status here, and the connection switches on automatically once it is approved. Changing it later sends it for review again.")}</p>}
            <div className="grid gap-3 md:grid-cols-2">
              <Field label={t("Carrier")} required>
                <Select value={kind} onValueChange={setKind} disabled={!!editing || !!catalogId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{kinds.map((k) => <SelectItem key={k.kind} value={k.kind}>{k.label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t("Name shown in Shipping")} required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={kind === "custom" ? "Corriere Rapido" : def?.label} /></Field>
            </div>
            <div className="flex flex-wrap gap-6 text-sm">
              {kind !== "custom" && kind !== "easypost" && kind !== "sendcloud" && kind !== "stokka" && <label className="flex items-center gap-2"><Switch checked={testMode} onCheckedChange={setTestMode} />{t("Test mode (use the carrier's sandbox)")}</label>}
              <label className="flex items-center gap-2"><Switch checked={active} onCheckedChange={setActive} disabled={kind === "custom" && (!editing || editing.reviewStatus !== "approved")} />{t("Switched on")}</label>
            </div>
            {def?.fields.length ? <div className="grid gap-3 md:grid-cols-2">{def.fields.map((f) => (
              <Field key={f.key} label={f.label} required={f.required} hint={f.help}>
                <Input type={f.secret ? "password" : "text"} autoComplete="off" value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  placeholder={f.secret && editing?.secretKeys.includes(f.key) ? t("Saved. Type to replace.") : f.placeholder} />
              </Field>))}</div> : null}
            <h3 className="pt-2 text-sm font-semibold">{t("Sender address (where parcels leave from)")}</h3>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label={t("Name")} required><Input value={sender.name} onChange={(e) => upd({ name: e.target.value })} /></Field>
              <Field label={t("Company")}><Input value={sender.company ?? ""} onChange={(e) => upd({ company: e.target.value })} /></Field>
              <Field label={t("Street")} required><Input value={sender.street1} onChange={(e) => upd({ street1: e.target.value })} /></Field>
              <Field label={t("City")} required><Input value={sender.city} onChange={(e) => upd({ city: e.target.value })} /></Field>
              <Field label={t("Postcode")} required><Input value={sender.postalCode} onChange={(e) => upd({ postalCode: e.target.value })} /></Field>
              <Field label={t("Province")}><Input value={sender.province ?? ""} maxLength={10} onChange={(e) => upd({ province: e.target.value })} /></Field>
              <Field label={t("Country (2 letters)")} required><Input value={sender.country} maxLength={2} onChange={(e) => upd({ country: e.target.value.toUpperCase() })} /></Field>
              <Field label={t("Phone")}><Input value={sender.phone ?? ""} onChange={(e) => upd({ phone: e.target.value })} /></Field>
            </div>
            {kind === "custom" && (
              <>
                <h3 className="pt-2 text-sm font-semibold">{t("Services and prices")}</h3>
                <p className="text-xs text-muted-foreground">{t("Price = base fee per parcel + price per kg × total weight. Leave max weight and countries empty for no limit; countries are 2-letter codes separated by commas.")}</p>
                {services.map((s, i) => (
                  <div key={i} className="grid grid-cols-2 gap-2 rounded-md border p-2 md:grid-cols-7">
                    <Input aria-label={t("Code")} placeholder={t("Code")} value={s.code} onChange={(e) => setSvc(i, { code: e.target.value })} />
                    <Input aria-label={t("Service name")} placeholder={t("Service name")} value={s.name} onChange={(e) => setSvc(i, { name: e.target.value })} />
                    <Input aria-label={t("Days")} placeholder={t("Days")} inputMode="numeric" value={s.transitDays} onChange={(e) => setSvc(i, { transitDays: e.target.value })} />
                    <Input aria-label={t("Base fee")} placeholder={t("Base fee")} inputMode="decimal" value={s.baseFee} onChange={(e) => setSvc(i, { baseFee: e.target.value })} />
                    <Input aria-label={t("Per kg")} placeholder={t("Per kg")} inputMode="decimal" value={s.perKg} onChange={(e) => setSvc(i, { perKg: e.target.value })} />
                    <Input aria-label={t("Max kg")} placeholder={t("Max kg")} inputMode="decimal" value={s.maxWeightKg} onChange={(e) => setSvc(i, { maxWeightKg: e.target.value })} />
                    <div className="flex gap-1"><Input aria-label={t("Countries")} placeholder="IT,FR" value={s.countries} onChange={(e) => setSvc(i, { countries: e.target.value })} />
                      <Button size="sm" variant="ghost" aria-label={t("Remove service")} onClick={() => setServices((all) => all.filter((_, j) => j !== i))}>×</Button></div>
                  </div>
                ))}
                <Button size="sm" variant="outline" onClick={() => setServices((all) => [...all, blankService()])}>{t("Add service")}</Button>
              </>
            )}
            {result && <p className="text-sm">{result}</p>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t("Cancel")}</Button>
            <Button disabled={busy || !name.trim()} onClick={save}>{t("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{t("Choose your carrier")}</DialogTitle>
            <DialogDescription>{t("Direct connections talk to the carrier's own system. Every other carrier can be connected as a custom connection with your own prices; Stokka checks it, then it connects automatically.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="max-h-[70vh] space-y-4 overflow-y-auto">
            <Input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Search carriers or countries")} aria-label={t("Search carriers or countries")} />
            {[{ title: t("One account, many carriers"), list: CARRIER_CATALOG.filter((c) => c.aggregator) }, { title: t("Direct connection · ready now"), list: CARRIER_CATALOG.filter((c) => c.integration && !c.aggregator) }, { title: t("Custom connection · reviewed by Stokka"), list: CARRIER_CATALOG.filter((c) => !c.integration) }].map((g) => {
              const q = search.trim().toLowerCase();
              const list = g.list.filter((c) => !q || `${c.name} ${c.regions} ${c.aka ?? ""}`.toLowerCase().includes(q));
              return list.length ? (
                <div key={g.title} className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase text-muted-foreground">{g.title}</h3>
                  <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                    {list.map((c) => (
                      <div key={c.id} className="space-y-1">
                      <button type="button" onClick={() => openFor(null, c)} className="flex items-center gap-3 rounded-md border p-2 text-left text-sm hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">
                        <CarrierLogo id={c.id} name={c.name} size={36} /><span><span className="block font-medium">{c.name}</span><span className="block text-xs text-muted-foreground">{c.regions}</span>{c.aka && <span className="block text-xs text-muted-foreground">{t("TNT is now part of FedEx")}</span>}</span>
                      </button>
                      {!c.integration && c.via && <p className="px-1 text-xs text-muted-foreground">{t("Live prices and labels, no review:")} {(["stokka", ...c.via] as const).map((v, i) => <span key={v}>{i > 0 && ", "}<button type="button" className="underline" onClick={() => openFor(null, CARRIER_CATALOG.find((x) => x.id === v))}>{v === "easypost" ? "EasyPost" : v === "sendcloud" ? "Sendcloud" : "Stokka Shipping"}</button></span>)}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null;
            })}
            <button type="button" onClick={() => openFor(null)} className="flex w-full items-center gap-3 rounded-md border border-dashed p-2 text-left text-sm hover:bg-subtle">
              <CarrierLogo id={null} size={36} /><span><span className="block font-medium">{t("Other carrier (not in the list)")}</span><span className="block text-xs text-muted-foreground">{t("Custom connection · reviewed by Stokka")}</span></span>
            </button>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
