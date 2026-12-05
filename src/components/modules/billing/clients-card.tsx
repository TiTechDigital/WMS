"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-session";
import type { ClientRow, ClientTerms } from "@/lib/api-client";
import { t } from "@/lib/i18n";

const RATES: [keyof ClientTerms, string][] = [
  ["perPickLine", "Per order line"], ["perUnit", "Per unit"], ["perCarton", "Per carton"], ["freightMarkupPct", "Freight markup %"],
  ["taxPct", "Tax %"], ["minimumCharge", "Minimum invoice"], ["storagePerPalletDay", "Per pallet per day"], ["storagePerUnitDay", "Per unit per day"],
];

/** Clients of a 3PL: which products each owns, its own rates (blank = company rate card) and its shelf-life rule. */
export function ClientsCard() {
  const [clients, setClients] = React.useState<ClientRow[]>([]);
  const [open, setOpen] = React.useState("");
  const [fresh, setFresh] = React.useState("");
  const [form, setForm] = React.useState<Record<string, string>>({});
  const [skus, setSkus] = React.useState("");
  const load = React.useCallback(() => { api.clients().then((r) => setClients(r.clients)).catch(() => undefined); }, []);
  React.useEffect(() => { load(); }, [load]);
  const fail = (e: unknown) => toast.error((e as Error).message);

  const choose = async (customer: string) => {
    try {
      const c = await api.client(customer);
      const f: Record<string, string> = { minShelfLifeDays: String(c.terms?.minShelfLifeDays ?? 0) };
      for (const [k] of RATES) f[k] = c.terms?.[k] == null ? "" : String(c.terms[k]);
      setForm(f); setSkus(c.skus.join("\n")); setOpen(customer);
    } catch (e) { fail(e); }
  };
  const saveTerms = async () => {
    const num = (k: string) => (form[k]?.trim() ? Number(form[k]) : null);
    const body = Object.fromEntries(RATES.map(([k]) => [k, num(k)])) as unknown as ClientTerms;
    body.minShelfLifeDays = Math.max(0, Math.round(Number(form.minShelfLifeDays) || 0));
    try { await api.saveClientTerms(open, body); toast.success(t("Terms saved for {name}", { name: open })); load(); } catch (e) { fail(e); }
  };
  const saveSkus = async () => {
    try {
      const r = await api.setClientProducts(open, skus.split(/[\s,;]+/).filter(Boolean));
      toast.success(t("{n} products now belong to {name}", { n: r.total, name: open })); load();
    } catch (e) { fail(e); }
  };
  const reset = async () => {
    try { await api.removeClientTerms(open); toast.success(t("{name} now uses the company rate card", { name: open })); await choose(open); load(); } catch (e) { fail(e); }
  };

  return (
    <section aria-label={t("Clients")} data-testid="clients-card" className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
      <div>
        <h2 className="text-sm font-semibold">{t("Clients")}</h2>
        <p className="text-xs text-muted-foreground">{t("For a warehouse that stores goods for other companies: say which products each client owns and give it its own rates. Anything left blank uses the company rate card.")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {clients.map((c) => (
          <Button key={c.customer} size="sm" variant={open === c.customer ? "default" : "outline"} onClick={() => choose(c.customer)}>
            {c.customer} <span className="ml-1 text-[11px] opacity-70">{t("{n} products", { n: c.products })}</span>
          </Button>
        ))}
        {clients.length === 0 && <p className="text-xs text-muted-foreground">{t("No clients yet. Add one below.")}</p>}
      </div>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const n = fresh.trim(); if (n) { setFresh(""); void choose(n); } }}>
        <label className="text-xs">{t("New client")}<Input value={fresh} onChange={(e) => setFresh(e.target.value)} className="mt-1 w-56" placeholder={t("Name exactly as on its orders")} /></label>
        <Button type="submit" variant="outline" size="sm">{t("Add")}</Button>
      </form>
      {open && (
        <div className="space-y-3 border-t pt-3">
          <h3 className="text-sm font-medium">{open}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {RATES.map(([k, label]) => <label key={k} className="text-xs">{t(label)}<Input inputMode="decimal" value={form[k] ?? ""} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className="mt-1" placeholder={t("Company")} /></label>)}
            <label className="text-xs">{t("Min. shelf life to ship (days)")}<Input inputMode="numeric" value={form.minShelfLifeDays ?? "0"} onChange={(e) => setForm((f) => ({ ...f, minShelfLifeDays: e.target.value }))} className="mt-1" /></label>
          </div>
          <div className="flex gap-2"><Button size="sm" onClick={saveTerms}>{t("Save terms")}</Button><Button size="sm" variant="outline" onClick={reset}>{t("Use company rates")}</Button></div>
          <label className="block text-xs">{t("Products this client owns (one SKU per line)")}
            <textarea value={skus} onChange={(e) => setSkus(e.target.value)} rows={4} className="mt-1 block w-full rounded-md border bg-surface px-2 py-1.5 font-mono text-xs" />
          </label>
          <Button size="sm" variant="outline" onClick={saveSkus}>{t("Save products")}</Button>
        </div>
      )}
    </section>
  );
}
