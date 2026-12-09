"use client";

import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionTitle } from "@/components/shared/description-list";
import { api } from "@/lib/api-session";
import { apiSession } from "@/lib/api-session";
import { useAuth } from "@/store/auth";
import type { CrossPreview } from "@/lib/api-client";
import type { InboundShipment } from "@/types";
import { t } from "@/lib/i18n";

const TONE: Record<string, "danger" | "warning" | "neutral"> = { urgent: "danger", high: "warning", normal: "neutral", low: "neutral" };

/** Goods still to arrive that could go straight to waiting orders: receive them into a dock or staging location and reserve them, with no putaway. */
export function CrossDock({ shipment }: { shipment: InboundShipment }) {
  const { can } = useAuth();
  const allowed = can("inbound.receive") && can("order.release");
  const siteId = apiSession.siteIds.get(shipment.warehouseId);
  const inboundId = apiSession.inboundIds.get(shipment.id);
  const places = (apiSession.locationIds.get(shipment.warehouseId) ?? []).filter((l) => l.type === "dock" || l.type === "staging");
  const [plan, setPlan] = React.useState<CrossPreview | null>(null);
  const [loc, setLoc] = React.useState("");
  const [qty, setQty] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!siteId || !inboundId) return;
    try { const p = await api.crossDockPreview(siteId, inboundId); setPlan(p); setQty(Object.fromEntries(p.lines.map((l) => [l.lineId, String(l.remaining)]))); } catch { setPlan(null); }
  }, [siteId, inboundId]);
  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => { setLoc((c) => c || places[0]?.id || ""); }, [places.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!siteId || !inboundId || !plan || plan.matches.length === 0) return null;

  async function go() {
    if (!plan || !siteId || !inboundId) return;
    const lines = plan.lines.map((l) => ({ lineId: l.lineId, quantity: Math.min(l.remaining, Math.max(0, Math.floor(Number(qty[l.lineId]) || 0))) })).filter((l) => l.quantity > 0);
    if (!lines.length || !loc) return;
    setBusy(true);
    try {
      const r = await api.crossDock(siteId, inboundId, { locationId: loc, lines });
      toast.success(t("Sent to {n} orders without putaway", { n: r.orders.length }), { description: r.skipped.length ? r.skipped.map((x) => `${x.number}: ${x.reason}`).join(" · ") : r.leftInLocation > 0 ? t("{n} units stay in {loc} for putaway", { n: r.leftInLocation, loc: r.location ?? "" }) : undefined });
      await apiSession.refresh();
      await load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div>
      <SectionTitle>{t("Cross-dock")}</SectionTitle>
      <p className="mb-2 text-xs text-muted-foreground">{t("These goods can complete orders that are waiting. Receive them into a dock or staging location and they are reserved for the orders at once, with no putaway.")}</p>
      <ul className="mb-3 space-y-1.5" aria-label={t("Orders the goods can complete")}>
        {plan.matches.map((m) => (
          <li key={m.orderId} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-[13px]">
            <span className="font-mono text-xs">{m.number}</span>
            <Badge tone={TONE[m.priority] ?? "neutral"}>{t(m.priority)}</Badge>
            <span className="text-muted-foreground">{m.customer}</span>
            <span className="ml-auto tabular text-xs">{m.incomingUnits} / {m.units} {t("units from this delivery")}</span>
          </li>
        ))}
      </ul>
      {places.length === 0 ? <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{t("Add a dock or staging location first: cross-docked goods wait there until they ship.")}</p> : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">{t("Unload to")}
            <select aria-label={t("Unload to")} className="mt-1 block h-8 rounded-md border bg-background px-2 text-sm" value={loc} onChange={(e) => setLoc(e.target.value)}>{places.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select>
          </label>
          {plan.lines.map((l) => (
            <label key={l.lineId} className="text-xs">{l.sku} <span className="text-muted-foreground">({t("up to")} {l.remaining})</span>
              <Input className="mt-1 h-8 w-24" type="number" min={0} max={l.remaining} value={qty[l.lineId] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [l.lineId]: e.target.value }))} aria-label={t("Received {sku}", { sku: l.sku })} />
            </label>
          ))}
          <Button size="sm" disabled={busy || !allowed || !loc} title={allowed ? undefined : t("Needs the Supervisor role")} onClick={go}>{t("Receive and send to orders")}</Button>
        </div>
      )}
    </div>
  );
}
