"use client";

import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { EmptyState } from "@/components/shared/empty-state";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { api } from "@/lib/api-session";
import { useAuth } from "@/store/auth";
import type { SlotOpenGroup, SlottingPlan } from "@/lib/api-client";
import { t } from "@/lib/i18n";

const KIND: Record<string, string> = { promote: "Give pick face", improve: "Move closer", swap: "Swap places", demote: "Free a pick face" };
const ABC_TONE = { A: "primary", B: "warning", C: "neutral", D: "neutral" } as const;
const m = (n: number) => `${Math.round(n).toLocaleString("en-US")} m`;

/** Slotting on the server's real data: orders of the last N days, the stock and the floor plan. Moves are released as transfer orders. */
export function SlottingPanel() {
  const { can } = useAuth();
  const allowed = can("transfer.create");
  const [sites, setSites] = React.useState<{ id: string; name: string }[]>([]);
  const [siteId, setSiteId] = React.useState("");
  const [days, setDays] = React.useState("90");
  const [maxMoves, setMaxMoves] = React.useState("30");
  const [minSaving, setMinSaving] = React.useState("20");
  const [mode, setMode] = React.useState<"flat" | "recent" | "seasonal">("recent");
  const [affinity, setAffinity] = React.useState("1");
  const [open, setOpen] = React.useState<SlotOpenGroup[]>([]);
  const [plan, setPlan] = React.useState<SlottingPlan | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);
  const q = () => ({ days: Math.max(7, Math.min(365, Math.floor(Number(days)) || 90)), maxMoves: Math.max(2, Math.min(100, Math.floor(Number(maxMoves)) || 30)), minSaving: Math.max(0, Number(minSaving) || 0), mode, affinity: Math.max(0, Math.min(10, Number(affinity) || 0)) });

  React.useEffect(() => { void api.sites().then((s) => { setSites(s.sites); setSiteId((c) => c || s.sites[0]?.id || ""); }).catch(fail); }, []);
  const load = React.useCallback(async () => {
    if (!siteId) return;
    setBusy(true);
    try { const [p, o] = await Promise.all([api.slotting(siteId, q()), api.slottingOpen(siteId)]); setPlan(p); setOpen(o.groups); setPicked(new Set(p.proposals.map((x) => x.id))); } catch (e) { fail(e); } finally { setBusy(false); }
  }, [siteId]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { void load(); }, [load]);

  async function release() {
    if (!plan || picked.size === 0) return;
    setBusy(true);
    try {
      const r = await api.applySlotting(siteId, { ...q(), ids: [...picked] });
      toast.success(t("Moves released"), { description: `${r.created} ${t("transfer orders")} · ${t("saves about {n} m of walking", { n: Math.round(r.savedM) })}` });
      await load();
    } catch (e) { fail(e); setBusy(false); }
  }
  async function finish(g: SlotOpenGroup, status: "in_transit" | "completed" | "cancelled") {
    setBusy(true);
    try { await api.transferStatus(siteId, g.transferId, status); toast.success(status === "completed" ? t("Moves completed") : status === "cancelled" ? t("Moves cancelled") : t("Moves started")); await load(); } catch (e) { fail(e); setBusy(false); }
  }
  const total = plan ? plan.proposals.filter((x) => picked.has(x.id)).reduce((s, x) => s + x.savingM, 0) : 0;

  return (
    <div className="space-y-4">
      {sites.length > 1 && <Field label={t("Warehouse")}><Select value={siteId} onValueChange={setSiteId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select></Field>}
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("Look back (days)")}><Input className="w-24" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
        <Field label={t("Max moves")}><Input className="w-24" inputMode="numeric" value={maxMoves} onChange={(e) => setMaxMoves(e.target.value)} /></Field>
        <Field label={t("Min. saving (m)")}><Input className="w-24" inputMode="numeric" value={minSaving} onChange={(e) => setMinSaving(e.target.value)} /></Field>
        <Field label={t("Demand")}><Select value={mode} onValueChange={(v) => setMode(v as typeof mode)}><SelectTrigger className="w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="recent">{t("Recent weighs more")}</SelectItem><SelectItem value="seasonal">{t("Recent + same period last year")}</SelectItem><SelectItem value="flat">{t("All days equal")}</SelectItem></SelectContent></Select></Field>
        <Field label={t("Ordered together (0–10)")}><Input className="w-24" inputMode="decimal" value={affinity} onChange={(e) => setAffinity(e.target.value)} /></Field>
        <Button size="sm" variant="outline" disabled={busy} onClick={load}>{t("Recalculate")}</Button>
      </div>
      {plan && plan.basis === "location_codes" && <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{t("There is no floor plan with these locations, so distances are estimated from the location codes. Draw the racks in Locations & Storage for real distances.")}</p>}
      {plan && (
        <>
          <Kpis items={[[t("Walking now (period)"), m(plan.currentM)], [t("After the moves"), m(plan.proposedM)], [t("Saved per day"), m(plan.savedPerDay)], [t("Moves proposed"), plan.proposals.reduce((s, p) => s + p.moves.length, 0)]]} />
          <h3 className="text-sm font-semibold">{t("Proposed moves")}</h3>
          {plan.proposals.length === 0 ? <EmptyState title={t("Slotting looks right")} description={t("No move saves enough walking, or there is no order history in this period yet.")} /> : (
            <>
              <MiniTable caption={t("Slotting proposals")} head={["", "Action", "Moves", "Why", { label: "Saves", right: true }]}>
                {plan.proposals.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2"><input type="checkbox" aria-label={`${t(KIND[p.kind])} ${p.moves[0].sku}`} checked={picked.has(p.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })} /></td>
                    <td className="px-3 py-2"><Badge tone={p.kind === "swap" ? "primary" : "neutral"}>{t(KIND[p.kind])}</Badge></td>
                    <td className="px-3 py-2 text-xs">{p.moves.map((x) => <div key={x.productId}><span className="font-mono">{x.sku}</span> ×{x.quantity}: <span className="font-mono">{x.from}</span> → <span className="font-mono">{x.to}</span> <span className="text-muted-foreground">({Math.round(x.fromCost)} → {Math.round(x.toCost)} m)</span>{(x.leftBehind ?? 0) > 0 && <span className="text-warning"> · {t("{n} stay behind", { n: x.leftBehind })}</span>}</div>)}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{p.reason}</td>
                    <td className="px-3 py-2 text-right tabular">{m(p.savingM)}</td>
                  </tr>
                ))}
              </MiniTable>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" disabled={busy || !allowed || picked.size === 0} title={allowed ? undefined : t("Needs the Supervisor role")} onClick={release}>{t("Release selected as transfer orders")}</Button>
                <span className="text-xs text-muted-foreground">{t("Selected")}: {picked.size} · {t("saves about {n} m of walking", { n: Math.round(total) })}</span>
              </div>
              <p className="text-xs text-muted-foreground">{t("Stock only moves when each transfer order is completed in Transfers. Held and reserved units never move: only the free part is moved. The two halves of a swap are completed together.")}</p>
            </>
          )}
          {open.length > 0 && (
            <>
              <h3 className="text-sm font-semibold">{t("Released moves")}</h3>
              <MiniTable caption={t("Released slotting moves")} head={["Status", "Moves", { label: "", right: true }]}>
                {open.map((g) => (
                  <tr key={g.key}>
                    <td className="px-3 py-2"><Badge tone="neutral">{t(g.status)}</Badge></td>
                    <td className="px-3 py-2 text-xs">{g.moves.map((x, i) => <div key={i}><span className="font-mono">{x.sku}</span> ×{x.quantity}: <span className="font-mono">{x.from}</span> → <span className="font-mono">{x.to}</span></div>)}</td>
                    <td className="px-3 py-2 text-right"><div className="flex justify-end gap-2"><Button size="sm" disabled={busy || !allowed} onClick={() => finish(g, "completed")}>{t("Complete")}</Button><Button size="sm" variant="outline" disabled={busy || !allowed} onClick={() => finish(g, "cancelled")}>{t("Cancel")}</Button></div></td>
                  </tr>
                ))}
              </MiniTable>
            </>
          )}
          {(plan.pairs?.length ?? 0) > 0 && (
            <>
              <h3 className="text-sm font-semibold">{t("Products ordered together")}</h3>
              <MiniTable caption={t("Products ordered together")} head={["Products", { label: "Orders", right: true }, { label: "Distance now", right: true }, { label: "After", right: true }]}>
                {plan.pairs!.slice(0, 20).map((x) => (
                  <tr key={`${x.a}|${x.b}`}>
                    <td className="px-3 py-2 font-mono text-xs">{x.skuA} + {x.skuB}</td>
                    <td className="px-3 py-2 text-right tabular">{x.orders}</td>
                    <td className="px-3 py-2 text-right tabular">{Math.round(x.nowM)} m</td>
                    <td className="px-3 py-2 text-right tabular">{Math.round(x.afterM)} m</td>
                  </tr>
                ))}
              </MiniTable>
            </>
          )}
          <h3 className="text-sm font-semibold">{t("Product classes (A/B/C by share of pick lines)")}</h3>
          <MiniTable caption={t("Product classes")} head={["Class", "Product", { label: "Picks", right: true }, { label: "Share", right: true }, "Picked from", { label: "Distance", right: true }]}>
            {plan.classes.slice(0, 50).map((c) => (
              <tr key={c.productId}>
                <td className="px-3 py-2"><Badge tone={ABC_TONE[c.abc]}>{c.abc}</Badge></td>
                <td className="px-3 py-2"><div className="max-w-[220px] truncate">{c.name}</div><div className="font-mono text-2xs text-muted-foreground">{c.sku}</div></td>
                <td className="px-3 py-2 text-right tabular">{c.picks}</td>
                <td className="px-3 py-2 text-right tabular">{Math.round(c.share * 100)}%</td>
                <td className="px-3 py-2 font-mono text-xs">{c.location ?? "–"}</td>
                <td className="px-3 py-2 text-right tabular">{c.cost === null ? "–" : `${Math.round(c.cost)} m`}</td>
              </tr>
            ))}
          </MiniTable>
        </>
      )}
    </div>
  );
}
