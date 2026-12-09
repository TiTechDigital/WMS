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
import type { DockAppt, DockClosure, DockDoor, DockHours, DockLink, DockMetrics, DockRules, DockSlot, DockYard as Yard, YardRow } from "@/lib/api-client";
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
  const [closures, setClosures] = React.useState<DockClosure[]>([]);
  const [doors, setDoors] = React.useState<DockDoor[]>([]);
  const [mailOk, setMailOk] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);

  const load = React.useCallback(async () => {
    if (!siteId) return;
    try {
      const [r, y, m] = await Promise.all([api.dockSettings(siteId), api.dockYard(siteId), api.dockMetrics(siteId, 30)]);
      setRules(r.settings); setMailOk(r.mailConfigured); setYard(y); setMetrics(m);
      const [c, d] = await Promise.all([api.dockClosures(siteId), api.dockDoors(siteId)]);
      setClosures(c.closures); setDoors(d.doors);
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
      {rules && allowed && <Rules siteId={siteId} rules={rules} mailOk={mailOk} run={run} />}
      {allowed && <Closures siteId={siteId} closures={closures} run={run} />}
      {allowed && doors.length > 0 && <Doors siteId={siteId} doors={doors} run={run} />}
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
      {kind === "door" && <div className={`text-xs tabular ${(r.onSiteMin ?? 0) > yard.freeMinutes ? "text-danger-text" : "text-muted-foreground"}`}>{t("On site")} {mins(r.onSiteMin)}{(r.onSiteMin ?? 0) > yard.freeMinutes ? ` · ${t("detention")}` : ""}{r.detentionAlertedAt ? ` · ${t("alert sent")}` : ""}</div>}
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
  React.useEffect(() => { api.dockSlots(siteId, date, slotsN, f.direction as "inbound" | "outbound").then((r) => { setSlots(r.slots); setZone(r.timezone); setStart(""); }).catch(() => setSlots([])); }, [siteId, date, slotsN, rules, f.direction]);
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

function Rules({ siteId, rules, mailOk, run }: { siteId: string; rules: DockRules; mailOk: boolean; run: Run }) {
  const [r, setR] = React.useState(rules);
  React.useEffect(() => setR(rules), [rules]);
  const num = (k: keyof DockRules) => (e: React.ChangeEvent<HTMLInputElement>) => setR((p) => ({ ...p, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }));
  const setDay = (d: number, f: (x: [string, string][]) => [string, string][]) => setR((p) => { const h: DockHours = { ...p.hours }; const next = f(h[String(d)] ?? []); if (next.length) h[String(d)] = next; else delete h[String(d)]; return { ...p, hours: h }; });
  const same = (d: number, from: number) => setR((p) => ({ ...p, hours: { ...p.hours, [String(d)]: (p.hours[String(from)] ?? []).map((x) => [...x] as [string, string]) } }));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Booking rules")}</h3>
      <div className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <p className="text-xs text-muted-foreground">{t("Opening hours for each day. Add a second range for a break (for example 08:00–12:00 and 13:00–17:00). A day with no hours is closed.")}</p>
        <ul className="space-y-2" aria-label={t("Opening hours")}>
          {DAYS.map(([d, name]) => {
            const ranges = r.hours[String(d)] ?? [];
            return (
              <li key={d} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-10 text-xs font-medium">{t(name)}</span>
                {ranges.length === 0 && <span className="text-xs text-muted-foreground">{t("closed")}</span>}
                {ranges.map((x, i) => (
                  <span key={i} className="inline-flex items-center gap-1">
                    <Input aria-label={`${t(name)} ${t("opens")}`} type="time" value={x[0]} onChange={(e) => setDay(d, (cur) => cur.map((y, j) => j === i ? [e.target.value, y[1]] : y))} className="h-8 w-28" />–
                    <Input aria-label={`${t(name)} ${t("closes")}`} type="time" value={x[1]} onChange={(e) => setDay(d, (cur) => cur.map((y, j) => j === i ? [y[0], e.target.value] : y))} className="h-8 w-28" />
                    <Button size="sm" variant="ghost" aria-label={`${t("Remove range")} ${t(name)}`} onClick={() => setDay(d, (cur) => cur.filter((_, j) => j !== i))}>×</Button>
                  </span>
                ))}
                {ranges.length < 4 && <Button size="sm" variant="outline" onClick={() => setDay(d, (cur) => [...cur, cur.length ? ["13:00", "17:00"] : ["08:00", "17:00"]])}>{ranges.length ? t("+ break") : t("Open")}</Button>}
                {d > 1 && (r.hours[String(d - 1)]?.length ?? 0) > 0 && <Button size="sm" variant="ghost" onClick={() => same(d, d - 1)}>{t("Same as previous day")}</Button>}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Time zone")}><Input value={r.timezone} onChange={(e) => setR((p) => ({ ...p, timezone: e.target.value }))} className="w-40" /></Field>
          <Field label={t("Slot (min)")}><Input inputMode="numeric" value={r.slotMinutes} onChange={num("slotMinutes")} className="w-20" /></Field>
          <Field label={t("Notice (h)")}><Input inputMode="numeric" value={r.leadHours} onChange={num("leadHours")} className="w-20" /></Field>
          <Field label={t("Days ahead")}><Input inputMode="numeric" value={r.maxDaysAhead} onChange={num("maxDaysAhead")} className="w-20" /></Field>
          <Field label={t("No-show after (min)")}><Input inputMode="numeric" value={r.graceMinutes} onChange={num("graceMinutes")} className="w-24" /></Field>
          <Field label={t("Free time on site (min)")}><Input inputMode="numeric" value={r.freeMinutes} onChange={num("freeMinutes")} className="w-24" /></Field>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Warehouse team email (alerts)")}><Input type="email" value={r.notifyEmail} onChange={(e) => setR((p) => ({ ...p, notifyEmail: e.target.value }))} className="w-64" /></Field>
          <label className="flex items-center gap-2 pb-2 text-xs"><input type="checkbox" checked={r.alertDetention} onChange={(e) => setR((p) => ({ ...p, alertDetention: e.target.checked }))} />{t("Alert when a truck stays beyond the free time")}</label>
          <Button onClick={() => run(() => api.saveDockSettings(siteId, r), t("Rules saved"))}>{t("Save rules")}</Button>
        </div>
        {!mailOk && <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{t("Email is not set up on this server (RESEND_API_KEY). Carriers still get a booking number and a calendar file on screen, and alerts still reach your webhooks, but no emails are sent.")}</p>}
      </div>
    </section>
  );
}

function Closures({ siteId, closures, run }: { siteId: string; closures: DockClosure[]; run: Run }) {
  const [day, setDay] = React.useState("");
  const [label, setLabel] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [year, setYear] = React.useState(String(new Date().getFullYear()));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Closures and holidays")}</h3>
      <div className="space-y-3 rounded-lg border bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Day")}><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="w-40" /></Field>
          <Field label={t("From (optional)")}><Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className="w-28" /></Field>
          <Field label={t("To (optional)")}><Input type="time" value={to} onChange={(e) => setTo(e.target.value)} className="w-28" /></Field>
          <Field label={t("Reason")}><Input value={label} onChange={(e) => setLabel(e.target.value)} className="w-44" /></Field>
          <Button disabled={!day || (!!from !== !!to)} onClick={() => run(async () => { await api.addDockClosure(siteId, { day, label, ...(from && to ? { from, to } : {}) }); setDay(""); setLabel(""); setFrom(""); setTo(""); })}>{t("Add closure")}</Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("Year")}><Input inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} className="w-24" /></Field>
          <Button variant="outline" onClick={() => run(async () => { const r = await api.addDockHolidays(siteId, Number(year)); toast.success(t("{n} holidays added", { n: r.added })); })}>{t("Add Italian public holidays")}</Button>
        </div>
        {closures.length > 0 && (
          <ul className="grid gap-1 sm:grid-cols-2" aria-label={t("Closures")}>
            {closures.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-[13px]">
                <span><span className="tabular">{c.day}</span> {c.from ? <span className="text-muted-foreground tabular">{c.from}–{c.to}</span> : <span className="text-muted-foreground">{t("all day")}</span>} {c.label && <span>· {c.label}</span>}</span>
                <Button size="sm" variant="ghost" aria-label={`${t("Remove")} ${c.day}`} onClick={() => run(() => api.removeDockClosure(siteId, c.id))}>×</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Doors({ siteId, doors, run }: { siteId: string; doors: DockDoor[]; run: Run }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Dock doors")}</h3>
      <p className="text-xs text-muted-foreground">{t("A door serves both directions unless you reserve it for deliveries or for collections.")}</p>
      <ul className="grid gap-2 sm:grid-cols-3" aria-label={t("Dock doors")}>
        {doors.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-2 rounded-md border bg-surface px-3 py-2 text-sm">
            <span className="font-mono">{d.code}{d.status !== "active" && <Badge tone="neutral" className="ml-2">{t(d.status)}</Badge>}</span>
            <select aria-label={`${t("Direction")} ${d.code}`} className="h-8 rounded-md border bg-surface px-2 text-sm" value={d.direction} onChange={(e) => run(() => api.setDockDoor(siteId, d.id, e.target.value as DockDoor["direction"]))}>
              <option value="both">{t("Both")}</option><option value="inbound">{t("Inbound only")}</option><option value="outbound">{t("Outbound only")}</option>
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TONE: Record<string, "primary" | "warning" | "success" | "neutral" | "danger"> = { scheduled: "primary", checked_in: "warning", completed: "success", cancelled: "neutral", no_show: "danger" };

/** Every appointment of the warehouse from the server: filter, search, move to another slot, cancel. */
export function DockList() {
  const { warehouse } = useWms();
  const { can } = useAuth();
  const allowed = can("dock.manage");
  const siteId = apiSession.siteIds.get(warehouse.id) ?? "";
  const [when, setWhen] = React.useState("upcoming");
  const [status, setStatus] = React.useState("");
  const [q, setQ] = React.useState("");
  const [rows, setRows] = React.useState<DockAppt[]>([]);
  const [moving, setMoving] = React.useState<DockAppt | null>(null);
  const [zone, setZone] = React.useState("UTC");
  const fail = (e: unknown) => toast.error((e as Error).message);
  const load = React.useCallback(async () => {
    if (!siteId) return;
    try { setRows((await api.dockAppointments(siteId, { when, status: status || undefined, q: q || undefined })).appointments); } catch (e) { fail(e); }
  }, [siteId, when, status, q]);
  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => { if (siteId) api.dockSettings(siteId).then((r) => setZone(r.settings.timezone)).catch(() => undefined); }, [siteId]);
  async function act(fn: () => Promise<unknown>, ok: string) { try { await fn(); toast.success(ok); await load(); } catch (e) { fail(e); } }
  const when_ = (a: DockAppt) => `${new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "2-digit", month: "2-digit" }).format(new Date(a.start))} ${hm(a.start, zone)}–${hm(a.end, zone)}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("Show")}><select value={when} onChange={(e) => setWhen(e.target.value)} className="h-9 rounded-md border bg-surface px-2 text-sm"><option value="upcoming">{t("Upcoming")}</option><option value="today">{t("Today")}</option><option value="past">{t("Past")}</option><option value="all">{t("All")}</option></select></Field>
        <Field label={t("Status")}><select value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-md border bg-surface px-2 text-sm"><option value="">{t("Any")}</option>{Object.keys(TONE).map((k) => <option key={k} value={k}>{t(k.replace("_", " "))}</option>)}</select></Field>
        <Field label={t("Search")}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Number, carrier or plate")} className="w-52" /></Field>
      </div>
      {rows.length === 0 ? <EmptyState title={t("No appointments")} /> : (
        <MiniTable caption={t("Dock appointments")} head={["ID", "Door", "Carrier", "Plate", "Window", "Source", "Status", { label: "Actions", right: true }]}>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="px-3 py-2 font-mono">{a.number}</td>
              <td className="px-3 py-2">{a.door} <span className="text-xs text-muted-foreground">{t(a.direction)}</span></td>
              <td className="px-3 py-2">{a.carrier}</td>
              <td className="px-3 py-2">{a.plate || "—"}</td>
              <td className="px-3 py-2 tabular">{when_(a)}</td>
              <td className="px-3 py-2 text-xs">{a.bookedBy === "carrier" ? t("carrier page") : t("staff")}</td>
              <td className="px-3 py-2"><Badge tone={TONE[a.status]}>{t(a.status.replace("_", " "))}</Badge></td>
              <td className="px-3 py-2 text-right">
                <span className="inline-flex gap-1">
                  {a.status === "scheduled" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => setMoving(moving?.id === a.id ? null : a)}>{t("Move")}</Button>}
                  {(a.status === "scheduled" || a.status === "checked_in") && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => act(() => api.dockStatus(siteId, a.id, "cancelled"), t("Cancelled"))}>{t("Cancel")}</Button>}
                </span>
              </td>
            </tr>
          ))}
        </MiniTable>
      )}
      {moving && <MoveSlot siteId={siteId} appt={moving} zone={zone} onDone={() => { setMoving(null); void load(); }} onClose={() => setMoving(null)} />}
    </div>
  );
}

function MoveSlot({ siteId, appt, zone, onDone, onClose }: { siteId: string; appt: DockAppt; zone: string; onDone: () => void; onClose: () => void }) {
  const [date, setDate] = React.useState(appt.start.slice(0, 10));
  const [slots, setSlots] = React.useState<DockSlot[]>([]);
  const [n, setN] = React.useState(1); // how many slot lengths the booking spans, kept when it moves
  const minutes = Math.max(1, Math.round((new Date(appt.end).getTime() - new Date(appt.start).getTime()) / 60000));
  React.useEffect(() => {
    api.dockSlots(siteId, date, 1, appt.direction as "inbound" | "outbound").then(async (first) => {
      const k = Math.max(1, Math.min(4, Math.round(minutes / first.slotMinutes)));
      setN(k);
      setSlots(k === 1 ? first.slots : (await api.dockSlots(siteId, date, k, appt.direction as "inbound" | "outbound")).slots);
    }).catch(() => setSlots([]));
  }, [siteId, date, appt.direction, minutes]);
  return (
    <div className="space-y-2 rounded-lg border bg-surface p-4 shadow-card">
      <div className="flex items-center justify-between"><h4 className="text-sm font-semibold">{t("Move {n}", { n: appt.number })}</h4><Button size="sm" variant="ghost" onClick={onClose}>×</Button></div>
      <Field label={t("New day")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" /></Field>
      <ul className="flex flex-wrap gap-2" aria-label={t("Available slots")}>
        {slots.map((s) => <li key={s.start}><button type="button" disabled={s.freeDoors === 0} onClick={async () => { try { await api.dockReschedule(siteId, appt.id, { start: s.start, slots: n }); toast.success(t("Moved")); onDone(); } catch (e) { toast.error((e as Error).message); } }} className={`h-9 rounded-md border bg-surface px-3 text-sm tabular ${s.freeDoors ? "" : "cursor-not-allowed opacity-40 line-through"}`}>{hm(s.start, zone)}</button></li>)}
      </ul>
      {slots.length === 0 && <p className="text-sm text-muted-foreground">{t("No slots on this day. The warehouse is closed or the day is outside the booking window.")}</p>}
    </div>
  );
}
