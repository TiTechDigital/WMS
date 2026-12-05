"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { DEFAULT_RULES, validateRules } from "@/lib/domain/rules";
import type { WmsRules } from "@/types";
import { t as tr } from "@/lib/i18n";

type Num = string | number;

/** Rules that drive allocation, replenishment, waves, putaway and alerts. Saved rules apply immediately everywhere. */
export function RulesView() {
  const { rules, actions, warehouse } = useWms();
  const { can } = useAuth();
  const allowed = can("rules.edit");
  const [d, setD] = React.useState<WmsRules>(rules);
  const [errors, setErrors] = React.useState<string[]>([]);
  React.useEffect(() => setD(rules), [rules]);
  const dirty = JSON.stringify(d) !== JSON.stringify(rules);

  const num = (v: Num) => (v === "" ? NaN : Number(v));
  const set = <K extends keyof WmsRules>(k: K, patch: Partial<WmsRules[K]>) => { setD((x) => ({ ...x, [k]: { ...x[k], ...patch } })); setErrors([]); };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateRules(d);
    if (errs.length) return setErrors(errs);
    const res = actions.setRules(d);
    if (res === undefined) return; // not permitted: the store already explained why
    if (res.length) return setErrors(res);
    toast.success(tr("Rules saved"), { description: tr("Allocation, waves and alerts use them from now on.") });
  };
  const numField = (label: string, value: Num, onChange: (n: number) => void, hint?: string) => (
    <Field label={label} hint={hint}><Input inputMode="numeric" value={Number.isNaN(value as number) ? "" : value} onChange={(e) => onChange(num(e.target.value))} /></Field>
  );

  return (
    <div className="space-y-4">
      <PageHeader title={tr("Warehouse Rules")} description={tr("How stock is allocated, replenished, waved and alerted · {name}", { name: warehouse.name })} />
      {!allowed && <p role="note" className="rounded-md border bg-subtle px-3 py-2 text-[13px] text-muted-foreground">{tr("Rules are read-only for your role. Managers and above can change them.")}</p>}
      <form onSubmit={save} noValidate className="max-w-4xl space-y-4">
        <fieldset disabled={!allowed} className="contents">
          <Card>
            <CardHeader title={tr("Allocation")} description={tr("Which stock an order reserves")} />
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Strategy")} hint={tr("FEFO takes the earliest expiry first; FIFO the oldest lot.")}>
                <Select value={d.allocation.strategy} onValueChange={(v) => set("allocation", { strategy: v as "FEFO" | "FIFO" })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="FEFO">{tr("FEFO (first expiry, first out)")}</SelectItem><SelectItem value="FIFO">{tr("FIFO (first in, first out)")}</SelectItem></SelectContent>
                </Select>
              </Field>
              {numField("Minimum shelf life (days)", d.allocation.minShelfLifeDays, (n) => set("allocation", { minShelfLifeDays: n }), "Stock expiring sooner is never allocated.")}
              <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-[13px]"><span>{tr("Allow partial allocation")}<span className="block text-2xs text-muted-foreground">{tr("Ship what is available; the rest becomes a backorder.")}</span></span><Switch checked={d.allocation.allowPartial} onCheckedChange={(v) => set("allocation", { allowPartial: v })} aria-label={tr("Allow partial allocation")} /></label>
              <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-[13px]"><span>{tr("Prefer pick faces")}<span className="block text-2xs text-muted-foreground">{tr("Break ties in favour of forward pick locations.")}</span></span><Switch checked={d.allocation.preferPickFace} onCheckedChange={(v) => set("allocation", { preferPickFace: v })} aria-label={tr("Prefer pick faces")} /></label>
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={tr("Replenishment")} description={tr("When pick faces are topped up from reserve")} />
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {numField("Trigger below (% full)", d.replenishment.triggerPct, (n) => set("replenishment", { triggerPct: n }))}
              {numField("Fill up to (% full)", d.replenishment.targetPct, (n) => set("replenishment", { targetPct: n }))}
              {(["pallet", "bulk"] as const).map((t) => (
                <label key={t} className="flex items-center justify-between gap-3 rounded-md border p-3 text-[13px]"><span>{tr("Source from")} {t} {tr("locations")}</span><Switch checked={d.replenishment.fromTypes.includes(t)} onCheckedChange={(v) => set("replenishment", { fromTypes: v ? [...new Set([...d.replenishment.fromTypes, t])] : d.replenishment.fromTypes.filter((x) => x !== t) })} aria-label={tr("Source from {t} locations", { t: t })} /></label>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={tr("Waves")} description={tr("How released orders are grouped")} />
            <CardContent className="grid gap-4 sm:grid-cols-3">
              <Field label={tr("Group by")}>
                <Select value={d.wave.groupBy} onValueChange={(v) => set("wave", { groupBy: v as WmsRules["wave"]["groupBy"] })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="carrier">{tr("Carrier")}</SelectItem><SelectItem value="zone">{tr("Pick zone")}</SelectItem><SelectItem value="priority">{tr("Priority")}</SelectItem></SelectContent>
                </Select>
              </Field>
              {numField("Max orders per wave", d.wave.maxOrders, (n) => set("wave", { maxOrders: n }))}
              {numField("Cut-off buffer (min)", d.wave.cutoffBufferMin, (n) => set("wave", { cutoffBufferMin: n }), "Waves shipping sooner than this are flagged.")}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={tr("Putaway and alerts")} />
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-[13px]"><span>{tr("Prefer consolidating a SKU")}</span><Switch checked={d.putaway.preferConsolidation} onCheckedChange={(v) => set("putaway", { preferConsolidation: v })} aria-label={tr("Prefer consolidating a SKU")} /></label>
              {numField("Minimum free units for putaway", d.putaway.minFreeUnits, (n) => set("putaway", { minFreeUnits: n }))}
              {numField("Expiry alert window (days)", d.alerts.expiryDays, (n) => set("alerts", { expiryDays: n }))}
              {numField("Cut-off risk alert (min)", d.alerts.cutoffRiskMin, (n) => set("alerts", { cutoffRiskMin: n }))}
            </CardContent>
          </Card>
        </fieldset>
        {errors.length > 0 && (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger-text">
            <p className="font-medium">{tr("Fix before saving:")}</p>
            <ul className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        <div className="flex gap-2">
          <Button type="submit" disabled={!allowed || !dirty}>{tr("Save rules")}</Button>
          <Button type="button" variant="ghost" disabled={!allowed} onClick={() => { setD(DEFAULT_RULES); setErrors([]); }}>{tr("Reset to defaults")}</Button>
        </div>
      </form>
    </div>
  );
}
