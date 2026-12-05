"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { MiniTable } from "@/components/shared/mini-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { REFERENCE_NOW } from "@/lib/constants";
import { validateRules } from "@/lib/domain/rules";
import { HIGHER_IS_BETTER, LOWER_IS_BETTER, SIM_LABELS, simulateRules, type SimulationResult } from "@/lib/domain/simulate";
import type { WmsRules } from "@/types";
import { t } from "@/lib/i18n";

const sel = "mt-1 block h-9 rounded-md border bg-surface px-2 text-sm";

export function SimulationView() {
  const { warehouse, orders, inventory, locations, rules, actions } = useWms();
  const { can } = useAuth();
  const [d, setD] = React.useState<WmsRules>(rules);
  const [msg, setMsg] = React.useState<string[]>([]);
  const ctx = React.useMemo(() => ({ orders, inventory, locations, warehouseId: warehouse.id, now: REFERENCE_NOW }), [orders, inventory, locations, warehouse.id]);
  const current = React.useMemo(() => simulateRules(rules, ctx), [rules, ctx]);
  const errors = validateRules(d);
  const candidate = React.useMemo(() => (errors.length ? null : simulateRules(d, ctx)), [d, ctx, errors.length]);
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  const changed = JSON.stringify(d) !== JSON.stringify(rules);

  const apply = () => {
    const errs = actions.setRules(d) as string[] | undefined;
    setMsg(errs ?? []);
    if (errs && errs.length === 0) toast.success(t("Rules applied to live operations"));
  };

  const keys = Object.keys(SIM_LABELS) as (keyof SimulationResult)[];
  const verdict = (k: keyof SimulationResult, a: number, b: number) => {
    if (a === b) return "—";
    const better = HIGHER_IS_BETTER.has(k) ? b > a : LOWER_IS_BETTER.has(k) ? b < a : null;
    return `${b > a ? "+" : ""}${Math.round((b - a) * 10) / 10}${better === null ? "" : better ? " (better)" : " (worse)"}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t("What-if Simulation")} description={t("Try different rules on today's open orders and stock before you change anything · {name}", { name: warehouse.name })} />
      <p className="rounded-md border bg-subtle px-3 py-2 text-xs text-muted-foreground">{t("Nothing here changes live data. The simulation runs new orders through allocation, waves and replenishment on a copy of the stock.")}</p>
      <form aria-label={t("Candidate rules")} onSubmit={(e) => e.preventDefault()} className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
        <label className="text-xs">{t("Allocation")}
          <select value={d.allocation.strategy} onChange={(e) => setD({ ...d, allocation: { ...d.allocation, strategy: e.target.value as "FEFO" | "FIFO" } })} className={sel}><option>{t("FEFO")}</option><option>{t("FIFO")}</option></select>
        </label>
        <label className="text-xs">{t("Partial orders")}
          <select value={String(d.allocation.allowPartial)} onChange={(e) => setD({ ...d, allocation: { ...d.allocation, allowPartial: e.target.value === "true" } })} className={sel}><option value="true">{t("Allowed")}</option><option value="false">{t("Not allowed")}</option></select>
        </label>
        <label className="text-xs">{t("Min. shelf life (days)")}<Input inputMode="numeric" value={Number.isNaN(d.allocation.minShelfLifeDays) ? "" : d.allocation.minShelfLifeDays} onChange={(e) => setD({ ...d, allocation: { ...d.allocation, minShelfLifeDays: num(e.target.value) } })} className="mt-1 w-28" /></label>
        <label className="text-xs">{t("Replenish trigger %")}<Input inputMode="numeric" value={Number.isNaN(d.replenishment.triggerPct) ? "" : d.replenishment.triggerPct} onChange={(e) => setD({ ...d, replenishment: { ...d.replenishment, triggerPct: num(e.target.value) } })} className="mt-1 w-28" /></label>
        <label className="text-xs">{t("Max orders per wave")}<Input inputMode="numeric" value={Number.isNaN(d.wave.maxOrders) ? "" : d.wave.maxOrders} onChange={(e) => setD({ ...d, wave: { ...d.wave, maxOrders: num(e.target.value) } })} className="mt-1 w-28" /></label>
        <label className="text-xs">{t("Wave grouping")}
          <select value={d.wave.groupBy} onChange={(e) => setD({ ...d, wave: { ...d.wave, groupBy: e.target.value as WmsRules["wave"]["groupBy"] } })} className={sel}><option value="carrier">{t("Carrier")}</option><option value="zone">{t("Pick zone")}</option><option value="priority">{t("Priority")}</option></select>
        </label>
        <Button type="button" variant="outline" onClick={() => { setD(rules); setMsg([]); }} disabled={!changed}>{t("Reset")}</Button>
        <Button type="button" onClick={apply} disabled={!changed || errors.length > 0 || !can("rules.edit")} title={can("rules.edit") ? undefined : t("Needs the Manager role")}>{t("Apply to live rules")}</Button>
        {errors.length > 0 && <ul role="alert" className="w-full text-sm text-danger-text">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        {msg.length > 0 && <ul role="alert" className="w-full text-sm text-danger-text">{msg.map((e) => <li key={e}>{e}</li>)}</ul>}
      </form>
      <MiniTable caption={t("Simulation result")} head={["Measure", { label: "Current rules", right: true }, { label: "Candidate rules", right: true }, { label: "Change", right: true }]}>
        {keys.map((k) => (
          <tr key={k}>
            <td className="px-3 py-2">{SIM_LABELS[k]}</td>
            <td className="px-3 py-2 text-right tabular">{current[k]}</td>
            <td className="px-3 py-2 text-right tabular">{candidate ? candidate[k] : "—"}</td>
            <td className="px-3 py-2 text-right tabular">{candidate ? verdict(k, current[k], candidate[k]) : "—"}</td>
          </tr>
        ))}
      </MiniTable>
    </div>
  );
}
