"use client";

import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { EmptyState } from "@/components/shared/empty-state";
import { api } from "@/lib/api-session";
import { useAuth } from "@/store/auth";
import type { PickWaveDetail, PickWaveRow } from "@/lib/api-client";
import { t } from "@/lib/i18n";

/** Wave and batch picking, zone picking and the put-wall, on the server's own orders. */
export function WavesPanel() {
  const { can, user } = useAuth();
  const canRelease = can("order.release"), canPick = can("pick.execute");
  const me = { key: user?.accountKey ?? user?.email ?? "me", name: user?.name ?? "Picker" };
  const [sites, setSites] = React.useState<{ id: string; name: string }[]>([]);
  const [siteId, setSiteId] = React.useState("");
  const [waves, setWaves] = React.useState<PickWaveRow[]>([]);
  const [eligible, setEligible] = React.useState(0);
  const [kind, setKind] = React.useState<"batch" | "putwall">("batch");
  const [max, setMax] = React.useState("20");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);

  React.useEffect(() => { void api.sites().then((s) => { setSites(s.sites); setSiteId((c) => c || s.sites[0]?.id || ""); }).catch(fail); }, []);
  const refresh = React.useCallback(async () => {
    if (!siteId) return;
    const [w, e] = await Promise.all([api.pickWaves(siteId), api.pickWaveEligible(siteId)]);
    setWaves(w.waves); setEligible(e.orders.length);
  }, [siteId]);
  React.useEffect(() => { void refresh().catch(fail); }, [refresh]);

  async function create() {
    setBusy(true);
    try {
      const r = await api.createPickWave(siteId, { kind, maxOrders: Math.max(1, Math.min(200, Math.floor(Number(max)) || 20)) });
      toast.success(t("Wave created"), { description: `${r.number} · ${r.orders} ${t("orders")}` });
      await refresh(); setOpenId(r.id);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      {sites.length > 1 && <Field label={t("Warehouse")}><Select value={siteId} onValueChange={(v) => { setSiteId(v); setOpenId(null); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select></Field>}
      <section className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <h2 className="text-sm font-semibold">{t("New wave")}</h2>
        <p className="text-xs text-muted-foreground">{t("A wave picks several orders together: one pick list by location instead of one walk per order. {n} allocated orders are waiting.", { n: eligible })}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("Type")}>
            <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
              <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="batch">{t("Batch: orders finish as they are picked")}</SelectItem>
                <SelectItem value="putwall">{t("Put-wall: pick together, sort into slots")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("Max orders")}><Input className="w-24" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} /></Field>
          <Button size="sm" disabled={busy || !canRelease || eligible === 0} title={canRelease ? undefined : t("Needs the Supervisor role")} onClick={create}>{t("Create wave")}</Button>
        </div>
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t("Waves")}</h2>
        {waves.length === 0 && <EmptyState title={t("No waves yet")} description={t("Create a wave from the allocated orders above.")} />}
        {waves.map((w) => (
          <div key={w.id} className="space-y-2 rounded-lg border bg-surface p-3 shadow-card">
            <button className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-sm" onClick={() => setOpenId(openId === w.id ? null : w.id)} aria-expanded={openId === w.id}>
              <span className="flex flex-wrap items-center gap-2"><strong>{w.number}</strong>
                <Badge tone={w.status === "completed" ? "success" : w.status === "cancelled" ? "neutral" : "primary"}>{t(w.status === "open" ? "Open" : w.status === "completed" ? "Completed" : "Cancelled")}</Badge>
                <Badge tone="neutral">{w.kind === "putwall" ? t("Put-wall") : t("Batch")}</Badge>
                <span className="text-xs text-muted-foreground">{w.ordersDone}/{w.orders} {t("orders")} · {w.picked}/{w.units} {t("units")}</span></span>
              <span className="w-40"><Progress value={w.units ? (w.picked / w.units) * 100 : 0} /></span>
            </button>
            {openId === w.id && <WaveConsole key={w.id} siteId={siteId} id={w.id} me={me} canPick={canPick} canRelease={canRelease} onChanged={refresh} />}
          </div>
        ))}
      </section>
    </div>
  );
}

function WaveConsole({ siteId, id, me, canPick, canRelease, onChanged }: { siteId: string; id: string; me: { key: string; name: string }; canPick: boolean; canRelease: boolean; onChanged: () => Promise<void> }) {
  const [d, setD] = React.useState<PickWaveDetail | null>(null);
  const [zone, setZone] = React.useState("all");
  const [qty, setQty] = React.useState<Record<string, string>>({});
  const [scan, setScan] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);
  const load = React.useCallback(async () => { setD(await api.pickWave(siteId, id)); }, [siteId, id]);
  React.useEffect(() => { void load().catch(fail); }, [load]);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await load(); await onChanged(); } catch (e) { fail(e); } finally { setBusy(false); } };
  if (!d) return <p className="text-xs text-muted-foreground">{t("Loading…")}</p>;
  const open = d.wave.status === "open";
  const lines = d.lines.filter((l) => zone === "all" || l.zone === zone);
  const sortTarget = (() => {
    const v = scan.trim().toLowerCase();
    if (!v) return null;
    for (const o of d.orders) { const l = o.lines.find((x) => x.sku.toLowerCase() === v && x.sorted < x.picked); if (l && o.status !== "completed") return { o, l }; }
    return null;
  })();
  return (
    <div className="space-y-3 border-t pt-3">
      {d.zones.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={zone === "all" ? "default" : "outline"} onClick={() => setZone("all")}>{t("All zones")}</Button>
          {d.zones.map((z) => (
            <span key={z.zone} className="flex items-center gap-1">
              <Button size="sm" variant={zone === z.zone ? "default" : "outline"} onClick={() => setZone(z.zone)}>{t("Zone")} {z.zone} · {z.picked}/{z.units}</Button>
              {z.assigneeName ? <Badge tone="neutral">{z.assigneeName}</Badge> : open && canPick && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => api.claimPickWaveZone(siteId, id, { zone: z.zone, ...me }))}>{t("Take zone")}</Button>}
            </span>
          ))}
        </div>
      )}
      <h3 className="text-xs font-semibold uppercase text-muted-foreground">{d.wave.kind === "putwall" ? t("Pick list (into the tote)") : t("Pick list")}</h3>
      {lines.map((l) => {
        const done = l.picked >= l.quantity;
        return (
          <div key={l.inventoryId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
            <span><strong className="font-mono">{l.location}</strong> · {l.sku} {l.name}
              <span className="block text-xs text-muted-foreground">{l.parts.map((p) => `${p.order}${d.wave.kind === "putwall" && p.slot ? ` (#${p.slot})` : ""} ×${p.quantity}`).join(" · ")}</span></span>
            <span className="flex items-center gap-2">
              <span className="tabular text-xs">{l.picked}/{l.quantity} {l.uom}</span>
              {open && !done && <>
                <Input className="h-8 w-16" inputMode="numeric" aria-label={`${l.sku} ${l.location}`} value={qty[l.inventoryId] ?? String(l.quantity)} onChange={(e) => setQty((q) => ({ ...q, [l.inventoryId]: e.target.value }))} />
                <Button size="sm" disabled={busy || !canPick} onClick={() => run(() => api.pickWaveLine(siteId, id, { inventoryId: l.inventoryId, quantity: Math.max(0, Math.floor(Number(qty[l.inventoryId] ?? l.quantity)) || 0), key: me.key }))}>{t("Confirm pick")}</Button>
              </>}
              {done && <Badge tone="success">{t("Picked")}</Badge>}
            </span>
          </div>
        );
      })}
      {d.wave.kind === "putwall" && (
        <>
          <h3 className="text-xs font-semibold uppercase text-muted-foreground">{t("Put-wall")}</h3>
          {open && canPick && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t("Scan or type the SKU")}><Input className="w-56" value={scan} onChange={(e) => setScan(e.target.value)} placeholder="SKU" /></Field>
              {scan.trim() && !sortTarget && <span className="text-xs text-muted-foreground">{t("Nothing waiting for this SKU.")}</span>}
              {sortTarget && <>
                <span className="rounded-md bg-primary-soft px-3 py-1.5 text-sm font-semibold">{t("Slot")} {sortTarget.o.slot} · {sortTarget.o.order}</span>
                <Button size="sm" disabled={busy} onClick={() => run(async () => { await api.sortPickWave(siteId, id, { taskId: sortTarget.o.taskId, productId: sortTarget.l.productId }); setScan(""); })}>{t("Put 1 in slot")}</Button>
              </>}
            </div>
          )}
          <div className="grid gap-2 md:grid-cols-3">
            {d.orders.map((o) => (
              <div key={o.taskId} className="space-y-1 rounded-md border p-2 text-xs">
                <div className="flex items-center justify-between"><strong>{t("Slot")} {o.slot} · {o.order}</strong>{o.status === "completed" && <Badge tone="success">{t("Complete")}</Badge>}</div>
                {o.lines.map((l) => <div key={l.productId} className="flex justify-between"><span>{l.sku}</span><span className="tabular">{l.sorted}/{l.quantity}</span></div>)}
              </div>
            ))}
          </div>
        </>
      )}
      {open && canRelease && d.lines.every((l) => l.picked === 0) && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => api.cancelPickWave(siteId, id))}>{t("Cancel wave")}</Button>}
    </div>
  );
}
