"use client";

import * as React from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/form-field";
import { EmptyState } from "@/components/shared/empty-state";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { api, apiSession } from "@/lib/api-session";
import { useAuth } from "@/store/auth";
import { useWms } from "@/store/wms-store";
import type { DockLink, DockMetrics, DockRules, DockSlot, DockYard as Yard, YardRow } from "@/lib/api-client";
import { t } from "@/lib/i18n";

const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]] as const;
const today = () => new Date().toISOString().slice(0, 10);
const hm = (iso: string, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const mins = (n: number | null) => (n === null ? "–" : `${n} min`);

/** Yard and dock appointments on the server: today's yard, booking by slot, carrier booking links, opening rules and reliability. */
export function DockYard() {
  const { warehouse } = useWms();
  const { can } = useAuth();
  const allowed = can("dock.manage");
  const siteId = apiSession.siteIds.get(warehouse.id) ?? "";
  const [rules, setRules] = React.useState<DockRules | null>(null);
  const [yard, setYard] = React.useState<Yard | null>(null);
  const [metrics, setMetrics] = React.useState<DockMetrics | null>(null);
  const [links, setLinks] = React.useState<DockLink[]>([]);
  const [busy, setBusy] = React.useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);

  const load = React.useCallback(async () => {
    if (!siteId) return;
    try {
      const [r, y, m] = await Promise.all([api.dockSettings(siteId), api.dockYard(siteId), api.dockMetrics(siteId, 30)]);
      setRules(r.settings); setYard(y); setMetrics(m);
      if (allowed) setLinks((await api.dockLinks(siteId)).links);
    } catch (e) { fail(e); }
  }, [siteId, allowed]);
  React.useEffect(() => { void load(); }, [load]);
  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await load(); } catch (e) { fail(e); } finally { setBusy(false); }
  }

  if (!siteId) return <EmptyState title={t("No warehouse connected")} />;
  return (
    <div className="space-y-6">
      {metrics && <Kpis items={[[t("On time"), metrics.totals.onTimePct === null ? "–" : `${metrics.totals.onTimePct}%`], [t("No-shows"), metrics.totals.noShowPct === null ? "–" : `${metrics.totals.noShowPct}%`], [t("Door use"), metrics.totals.utilisationPct === null ? "–" : `${metrics.totals.utilisationPct}%`], [t("Detention"), `${metrics.totals.detentionMin} min`]]} />}
      {yard && <YardBoard yard={yard} zone={rules?.timezone ?? "UTC"} allowed={allowed} busy={busy} siteId={siteId} run={run} />}
      <BookSlot siteId={siteId} rules={rules} allowed={allowed} run={run} />
      {allowed && <Links siteId={siteId} links={links} run={run} />}
      {rules && allowed && <Rules siteId={siteId} rules={rules} run={run} />}
      {metrics && metrics.carriers.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t("Carriers, last {n} days", { n: metrics.days })}</h3>
          <MiniTable caption={t("Carrier reliability")} head={["Carrier", { label: "Booked", right: true }, { label: "No-shows", right: true }, { label: "On time", right: true }, { label: "Wait", right: true }, { label: "On site", right: true }, { label: "Detention", right: true }]}>
            {metrics.carriers.map((c) => (
              <tr key={c.carrier}>
                <td className="px-3 py-2">{c.carrier}</td>
                <td className="px-3 py-2 text-right tabular">{c.booked}</td>
                <td className="px-3 py-2 text-right tabular">{c.noShows}</td>
                <td className="px-3 py-2 text-right tabular">{c.arrived ? `${Math.round((c.onTime / c.arrived) * 100)}%` : "–"}</td>
                <td className="px-3 py-2 text-right tabular">{c.avgWaitMin} min</td>
                <td className="px-3 py-2 text-right tabular">{c.avgOnSiteMin} min</td>
                <td className="px-3 py-2 text-right tabular">{c.detentionMin} min</td>
              </tr>
            ))}
          </MiniTable>
        </section>
      )}
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

function YardBoard({ yard, zone, allowed, busy, siteId, run }: { yard: Yard; zone: string; allowed: boolean; busy: boolean; siteId: string; run: Run }) {
  const [plate, setPlate] = React.useState<Record<string, string>>({});
  const cols: { key: keyof Yard; title: string; rows: YardRow[] }[] = [
    { key: "expected", title: t("Expected"), rows: yard.expected }, { key: "atGate", title: t("At the gate"), rows: yard.atGate },
    { key: "atDoor", title: t("At a door"), rows: yard.atDoor }, { key: "done", title: t("Done"), rows: yard.done },
  ];
  const card = (r: YardRow, kind: string) => (
    <li key={r.id} className="space-y-1 rounded-md border bg-surface px-3 py-2 text-[13px]">
      <div className="flex items-center justify-between gap-2"><span className="font-mono text-xs">{r.number}</span><Badge tone={r.direction === "inbound" ? "primary" : "neutral"}>{t(r.direction)}</Badge></div>
      <div>{r.carrier}{r.plate ? <span className="text-muted-foreground"> · {r.plate}</span> : null}</div>
      <div className="text-xs text-muted-foreground tabular">{hm(r.start, zone)}–{hm(r.end, zone)} · {r.door}{r.pallets ? ` · ${r.pallets} ${t("pallets")}` : ""}{r.inbound ? ` · ${r.inbound}` : ""}</div>
      {kind === "gate" && <div className={`text-xs tabular ${(r.waitMin ?? 0) > 30 ? "text-warning-text" : "text-muted-foreground"}`}>{t("Waiting")} {mins(r.waitMin)}{r.yardSpot ? ` · ${r.yardSpot}` : ""}</div>}
      {kind === "door" && <div className={`text-xs tabular ${(r.onSiteMin ?? 0) > yard.freeMinutes ? "text-danger-text" : "text-muted-foreground"}`}>{t("On site")} {mins(r.onSiteMin)}{(r.onSiteMin ?? 0) > yard.freeMinutes ? ` · ${t("detention")}` : ""}</div>}
      {kind === "done" && <div className="text-xs text-muted-foreground tabular">{t("On site")} {mins(r.onSiteMin)}</div>}
      {allowed && kind === "expected" && (
        <div className="flex flex-wrap items-center gap-1 pt-1">
          <Input aria-label={t("Plate")} placeholder={t("Plate")} className="h-7 w-24" value={plate[r.id] ?? r.plate} onChange={(e) => setPlate((p) => ({ ...p, [r.id]: e.target.value }))} />
          <Button size="sm" disabled={busy} onClick={() => run(() => api.dockCheckIn(siteId, r.id, { plate: plate[r.id] ?? undefined }), t("Checked in"))}>{t("Check in")}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => api.dockStatus(siteId, r.id, "no_show"))}>{t("No-show")}</Button>
        </div>
      )}
      {allowed && kind === "gate" && <div className="pt-1"><Button size="sm" disabled={busy} onClick={() => run(() => api.dockDock(siteId, r.id), t("At the door"))}>{t("Send to door")} {r.door}</Button></div>}
      {allowed && kind === "door" && <div className="pt-1"><Button size="sm" disabled={busy} onClick={() => run(() => api.dockStatus(siteId, r.id, "completed"), t("Completed"))}>{t("Truck left")}</Button></div>}
    </li>
  );
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Yard")} · {yard.date}</h3>
      <div className="grid gap-3 md:grid-cols-4">
        {cols.map((c, i) => (
          <div key={c.key} className="space-y-2 rounded-lg border bg-subtle p-2">
            <div className="flex items-center justify-between px-1 text-xs font-medium"><span>{c.title}</span><span className="tabular text-muted-foreground">{c.rows.length}</span></div>
            <ul aria-label={c.title} className="space-y-2">{c.rows.map((r) => card(r, ["expected", "gate", "door", "done"][i]))}</ul>
          </div>
        ))}
      </div>
      {yard.missed.length > 0 && <p className="text-xs text-muted-foreground">{t("Missed or cancelled today")}: {yard.missed.map((m) => `${m.number} (${t(m.status.replace("_", " "))})`).join(", ")}</p>}
    </section>
  );
}

function BookSlot({ siteId, rules, allowed, run }: { siteId: string; rules: DockRules | null; allowed: boolean; run: Run }) {
  const [date, setDate] = React.useState(today());
  const [slotsN, setSlotsN] = React.useState(1);
  const [slots, setSlots] = React.useState<DockSlot[]>([]);
  const [zone, setZone] = React.useState("UTC");
  const [start, setStart] = React.useState("");
  const [f, setF] = React.useState({ carrier: "", direction: "inbound", plate: "", pallets: "", inboundNumber: "" });
  React.useEffect(() => { api.dockSlots(siteId, date, slotsN).then((r) => { setSlots(r.slots); setZone(r.timezone); setStart(""); }).catch(() => setSlots([])); }, [siteId, date, slotsN, rules]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Book a slot")}</h3>
      <div className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Day")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" /></Field>
          <Field label={t("Length")}><select value={slotsN} onChange={(e) => setSlotsN(Number(e.target.value))} className="h-9 rounded-md border bg-surface px-2 text-sm">{[1, 2, 3, 4].filter((n) => n * (rules?.slotMinutes ?? 60) <= 240).map((n) => <option key={n} value={n}>{n * (rules?.slotMinutes ?? 60)} min</option>)}</select></Field>
        </div>
        {slots.length === 0 ? <p className="text-sm text-muted-foreground">{t("No slots on this day. The warehouse is closed or the day is outside the booking window.")}</p> : (
          <ul className="flex flex-wrap gap-2" aria-label={t("Available slots")}>
            {slots.map((s) => <li key={s.start}><button type="button" disabled={s.freeDoors === 0} aria-pressed={start === s.start} onClick={() => setStart(s.start)} className={`h-9 rounded-md border px-3 text-sm tabular ${start === s.start ? "border-primary bg-primary text-primary-foreground" : "bg-surface"} ${s.freeDoors ? "" : "cursor-not-allowed opacity-40 line-through"}`}>{hm(s.start, zone)} <span className="text-2xs opacity-70">({s.freeDoors})</span></button></li>)}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Carrier")}><Input value={f.carrier} onChange={set("carrier")} className="w-40" /></Field>
          <Field label={t("Direction")}><select value={f.direction} onChange={set("direction")} className="h-9 rounded-md border bg-surface px-2 text-sm"><option value="inbound">{t("Inbound")}</option><option value="outbound">{t("Outbound")}</option></select></Field>
          <Field label={t("Plate")}><Input value={f.plate} onChange={set("plate")} className="w-28" /></Field>
          <Field label={t("Pallets")}><Input inputMode="numeric" value={f.pallets} onChange={set("pallets")} className="w-20" /></Field>
          <Field label={t("ASN (optional)")}><Input value={f.inboundNumber} onChange={set("inboundNumber")} className="w-32" /></Field>
          <Button disabled={!allowed || !start || !f.carrier.trim()} title={allowed ? undefined : t("Needs the Supervisor role")}
            onClick={() => run(async () => { const r = await api.dockBook(siteId, { start, slots: slotsN, direction: f.direction as "inbound" | "outbound", carrier: f.carrier.trim(), plate: f.plate, pallets: Math.floor(Number(f.pallets) || 0), inboundNumber: f.inboundNumber.trim() || undefined }); toast.success(t("{n} booked on {door}", { n: r.number, door: r.door })); setStart(""); setF((p) => ({ ...p, carrier: "", plate: "", pallets: "", inboundNumber: "" })); }, undefined)}>{t("Book")}</Button>
        </div>
      </div>
    </section>
  );
}

function Links({ siteId, links, run }: { siteId: string; links: DockLink[]; run: Run }) {
  const [label, setLabel] = React.useState("");
  const [carrier, setCarrier] = React.useState("");
  const [direction, setDirection] = React.useState<"inbound" | "outbound" | "both">("both");
  const [fresh, setFresh] = React.useState<string | null>(null);
  const url = fresh && typeof window !== "undefined" ? `${window.location.origin}/book/${fresh}` : "";
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Carrier booking links")}</h3>
      <p className="text-xs text-muted-foreground">{t("Send a link to a carrier or client: they pick a free slot on their own, no account needed, and cancel with a code. The link is shown once.")}</p>
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
        <Field label={t("Label")}><Input value={label} onChange={(e) => setLabel(e.target.value)} className="w-40" /></Field>
        <Field label={t("Fixed carrier (optional)")}><Input value={carrier} onChange={(e) => setCarrier(e.target.value)} className="w-40" /></Field>
        <Field label={t("Direction")}><select value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)} className="h-9 rounded-md border bg-surface px-2 text-sm"><option value="both">{t("Both")}</option><option value="inbound">{t("Inbound")}</option><option value="outbound">{t("Outbound")}</option></select></Field>
        <Button disabled={!label.trim()} onClick={() => run(async () => { const r = await api.createDockLink(siteId, { label: label.trim(), carrier: carrier.trim(), direction }); setFresh(r.token); setLabel(""); setCarrier(""); })}>{t("Create link")}</Button>
      </div>
      {url && (
        <div role="status" className="space-y-1 rounded-md border border-success/40 bg-success-soft px-3 py-2 text-sm">
          <div className="text-xs font-medium">{t("Copy it now: it will not be shown again.")}</div>
          <div className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all text-xs">{url}</code><Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(url); toast.success(t("Copied")); }}>{t("Copy")}</Button></div>
        </div>
      )}
      {links.length > 0 && (
        <MiniTable caption={t("Booking links")} head={["Label", "Carrier", "Direction", { label: "Open bookings", right: true }, "Last used", { label: "", right: true }]}>
          {links.map((l) => (
            <tr key={l.id}>
              <td className="px-3 py-2">{l.label}{!l.active && <Badge tone="neutral" className="ml-2">{t("off")}</Badge>}</td>
              <td className="px-3 py-2">{l.carrier || t("any")}</td>
              <td className="px-3 py-2">{t(l.direction)}</td>
              <td className="px-3 py-2 text-right tabular">{l.open} / {l.maxOpen}</td>
              <td className="px-3 py-2 text-xs text-muted-foreground">{l.lastUsedAt ? new Date(l.lastUsedAt).toLocaleString() : "–"}</td>
              <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => run(() => api.setDockLink(siteId, l.id, !l.active))}>{l.active ? t("Switch off") : t("Switch on")}</Button></td>
            </tr>
          ))}
        </MiniTable>
      )}
    </section>
  );
}

function Rules({ siteId, rules, run }: { siteId: string; rules: DockRules; run: Run }) {
  const [r, setR] = React.useState(rules);
  React.useEffect(() => setR(rules), [rules]);
  const num = (k: keyof DockRules) => (e: React.ChangeEvent<HTMLInputElement>) => setR((p) => ({ ...p, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Booking rules")}</h3>
      <div className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Open days")}>
          {DAYS.map(([d, name]) => <label key={d} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={r.openDays.includes(d)} onChange={(e) => setR((p) => ({ ...p, openDays: e.target.checked ? [...p.openDays, d].sort() : p.openDays.filter((x) => x !== d) }))} />{t(name)}</label>)}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Opens")}><Input type="time" value={r.openFrom} onChange={(e) => setR((p) => ({ ...p, openFrom: e.target.value }))} className="w-28" /></Field>
          <Field label={t("Closes")}><Input type="time" value={r.openTo} onChange={(e) => setR((p) => ({ ...p, openTo: e.target.value }))} className="w-28" /></Field>
          <Field label={t("Time zone")}><Input value={r.timezone} onChange={(e) => setR((p) => ({ ...p, timezone: e.target.value }))} className="w-40" /></Field>
          <Field label={t("Slot (min)")}><Input inputMode="numeric" value={r.slotMinutes} onChange={num("slotMinutes")} className="w-20" /></Field>
          <Field label={t("Notice (h)")}><Input inputMode="numeric" value={r.leadHours} onChange={num("leadHours")} className="w-20" /></Field>
          <Field label={t("Days ahead")}><Input inputMode="numeric" value={r.maxDaysAhead} onChange={num("maxDaysAhead")} className="w-20" /></Field>
          <Field label={t("No-show after (min)")}><Input inputMode="numeric" value={r.graceMinutes} onChange={num("graceMinutes")} className="w-24" /></Field>
          <Field label={t("Free time on site (min)")}><Input inputMode="numeric" value={r.freeMinutes} onChange={num("freeMinutes")} className="w-24" /></Field>
          <Button onClick={() => run(() => api.saveDockSettings(siteId, r), t("Rules saved"))}>{t("Save rules")}</Button>
        </div>
      </div>
    </section>
  );
}
