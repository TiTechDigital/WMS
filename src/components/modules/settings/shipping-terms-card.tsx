"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-session";
import type { ShippingCompany } from "@/lib/api-client";
import { formatCurrency } from "@/lib/format";
import { t } from "@/lib/i18n";

/** For Stokka staff only: each company's price rule for Stokka Shipping, what they owe, and Stokka's margin. */
export function ShippingTermsCard() {
  const [reviewer, setReviewer] = useState(false);
  const [rows, setRows] = useState<ShippingCompany[]>([]);
  const [edit, setEdit] = useState<Record<string, { markupPct: string; labelFee: string; monthlyFee: string; creditLimit: string }>>({});
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);
  useEffect(() => { void api.platformMe().then((r) => setReviewer(r.reviewer)).catch(() => undefined); }, []);
  const load = useCallback(async () => { setRows((await api.platformShipping()).companies); }, []);
  useEffect(() => {
    if (!reviewer) return;
    void load().catch(fail);
    const again = () => void load().catch(fail);
    window.addEventListener("wms:carriers-changed", again);
    return () => window.removeEventListener("wms:carriers-changed", again);
  }, [reviewer, load]);
  if (!reviewer) return null;
  const eur = (n: number) => formatCurrency(n, true);
  const val = (r: ShippingCompany) => edit[r.tenantId] ?? { markupPct: String(r.markupPct), labelFee: String(r.labelFee), monthlyFee: String(r.monthlyFee), creditLimit: String(r.creditLimit) };
  const set = (r: ShippingCompany, k: keyof ReturnType<typeof val>, v: string) => setEdit((e) => ({ ...e, [r.tenantId]: { ...val(r), [k]: v } }));
  async function save(r: ShippingCompany) {
    const v = val(r);
    setBusy(true);
    try { await api.setShippingTerms(r.tenantId, { markupPct: Number(v.markupPct), labelFee: Number(v.labelFee), monthlyFee: Number(v.monthlyFee), creditLimit: Number(v.creditLimit) }); toast.success(t("Saved")); setEdit(({ [r.tenantId]: _, ...rest }) => rest); await load(); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function invoiced(r: ShippingCompany) {
    if (!window.confirm(t("Mark everything open for this company as invoiced?"))) return;
    setBusy(true);
    try { await api.markShippingInvoiced(r.tenantId); await load(); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  return (
    <Card>
      <CardHeader title={t("Stokka Shipping accounts")} description={t("Companies shipping through Stokka. Set what each pays, see what they owe and what it costs Stokka.")} />
      <CardContent className="space-y-3">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("Nothing here.")}</p>}
        {rows.map((r) => {
          const v = val(r);
          return (
            <div key={r.tenantId} className="space-y-2 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{r.company}</strong>
                <span className="text-xs text-muted-foreground">{r.labelsThisMonth} {t("labels this month")} · {t("Owed")} {eur(r.owedUnbilled)} · {t("Stokka cost")} {eur(r.costUnbilled)} · {t("Margin")} {eur(r.owedUnbilled - r.costUnbilled)}</span>
              </div>
              <div className="grid gap-2 md:grid-cols-4">
                {([["markupPct", "Markup %"], ["labelFee", "Fee per parcel"], ["monthlyFee", "Monthly fee"], ["creditLimit", "Credit limit"]] as const).map(([k, label]) => (
                  <label key={k} className="space-y-1 text-xs text-muted-foreground">{t(label)}<Input inputMode="decimal" value={v[k]} onChange={(e) => set(r, k, e.target.value)} /></label>
                ))}
              </div>
              <div className="flex gap-2"><Button size="sm" disabled={busy || !edit[r.tenantId]} onClick={() => save(r)}>{t("Save")}</Button><Button size="sm" variant="outline" disabled={busy || r.owedUnbilled === 0} onClick={() => invoiced(r)}>{t("Mark as invoiced")}</Button></div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
