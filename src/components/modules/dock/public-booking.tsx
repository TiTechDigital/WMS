"use client";

import * as React from "react";
import { api } from "@/lib/api-session";
import { ApiError, type PublicDockInfo } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";

const todayIso = () => new Date().toISOString().slice(0, 10);
const fmt = (iso: string, zone: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const fmtDay = (iso: string, zone: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: "short", day: "2-digit", month: "short", year: "numeric" }).format(new Date(iso));
type Done = { number: string; cancelCode: string; start: string; end: string; timezone: string; emailSent: boolean | null };

/** A calendar file the carrier can open in any calendar app: works even when no email could be sent. */
function downloadIcs(d: Done, place: string) {
  const z = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "");
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Stokka//Dock//EN", "BEGIN:VEVENT", `UID:${d.number}@stokka`, `DTSTAMP:${z(new Date().toISOString())}`, `DTSTART:${z(new Date(d.start).toISOString())}`, `DTEND:${z(new Date(d.end).toISOString())}`, `SUMMARY:Dock ${d.number}`, `DESCRIPTION:Booking ${d.number} - cancel code ${d.cancelCode}`, `LOCATION:${place}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
  a.download = `${d.number}.ics`; a.click(); URL.revokeObjectURL(a.href);
}

/** The page a carrier opens from a link: pick a free slot, say who is coming, get a number and a cancel code. No account. */
export function PublicBooking({ token }: { token: string }) {
  const [info, setInfo] = React.useState<PublicDockInfo | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [date, setDate] = React.useState(todayIso());
  const [slotsN, setSlotsN] = React.useState(1);
  const [slots, setSlots] = React.useState<{ start: string; end: string; free: boolean }[]>([]);
  const [zone, setZone] = React.useState("UTC");
  const [start, setStart] = React.useState("");
  const [f, setF] = React.useState({ carrier: "", direction: "inbound", contactName: "", contactEmail: "", contactPhone: "", plate: "", pallets: "", ref: "" });
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<Done | null>(null);
  const [cancel, setCancel] = React.useState({ number: "", code: "" });
  const [cancelled, setCancelled] = React.useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const msg = (e: unknown) => (e as ApiError).message ?? t("Something went wrong.");

  React.useEffect(() => { api.publicDock(token).then((i) => { setInfo(i); if (i.direction !== "both") setF((p) => ({ ...p, direction: i.direction })); }).catch((e) => setError(msg(e))); }, [token]);
  const load = React.useCallback(async () => {
    if (!info) return;
    try { const r = await api.publicDockSlots(token, date, slotsN, f.direction as "inbound" | "outbound"); setSlots(r.slots); setZone(r.timezone); setStart(""); setError(null); } catch (e) { setError(msg(e)); }
  }, [info, token, date, slotsN, f.direction]);
  React.useEffect(() => { void load(); }, [load]);

  async function book(e: React.FormEvent) {
    e.preventDefault();
    if (!start) return;
    setBusy(true); setError(null);
    try {
      setDone(await api.publicDockBook(token, { start, slots: slotsN, direction: f.direction as "inbound" | "outbound", carrier: f.carrier || undefined, contactName: f.contactName, contactEmail: f.contactEmail, contactPhone: f.contactPhone, plate: f.plate, pallets: Math.max(0, Math.floor(Number(f.pallets) || 0)), ref: f.ref || undefined }));
    } catch (e2) { setError(msg(e2)); void load(); } finally { setBusy(false); }
  }
  async function doCancel(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api.publicDockCancel(token, cancel.number.trim(), cancel.code.trim()); setCancelled(true); setCancel({ number: "", code: "" }); void load(); } catch (e2) { setError(msg(e2)); } finally { setBusy(false); }
  }

  if (!info) return <main className="mx-auto max-w-xl p-6"><p role={error ? "alert" : "status"} className="text-sm">{error ?? t("Loading…")}</p></main>;
  const inp = "mt-1 block w-full";
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4 sm:p-8">
      <header>
        <h1 className="text-xl font-semibold">{t("Book a dock slot")}</h1>
        <p className="text-sm text-muted-foreground">{info.company} · {info.site}{info.carrier ? ` · ${info.carrier}` : ""}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("Slots of {n} minutes ({zone}). Book at least {h} hours ahead.", { zone: info.rules.timezone, n: info.rules.slotMinutes, h: info.rules.leadHours })}</p>
      </header>
      {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-text">{error}</p>}

      {done ? (
        <section aria-label={t("Booking confirmed")} className="space-y-2 rounded-lg border bg-surface p-4 shadow-card">
          <h2 className="font-semibold">{t("Booking confirmed")}</h2>
          <p className="text-sm">{fmtDay(done.start, done.timezone)} · {fmt(done.start, done.timezone)}–{fmt(done.end, done.timezone)}</p>
          <dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-xs text-muted-foreground">{t("Booking number")}</dt><dd className="font-mono text-base">{done.number}</dd></div><div><dt className="text-xs text-muted-foreground">{t("Cancel code")}</dt><dd className="font-mono text-base">{done.cancelCode}</dd></div></dl>
          <p className="text-xs text-muted-foreground">{t("Keep the number and the code: you need both to cancel. Show the number at the gate.")}</p>
          {done.emailSent === true && <p role="status" className="text-xs text-success-text">{t("A confirmation was sent to your email.")}</p>}
          {done.emailSent !== true && <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{done.emailSent === false ? t("We could not send an email. Write the number and code down, or save the calendar file.") : t("No email was given. Write the number and code down, or save the calendar file.")}</p>}
          <Button variant="outline" size="sm" onClick={() => downloadIcs(done, `${info.company} - ${info.site}`)}>{t("Save to calendar")}</Button>
          <Button variant="outline" size="sm" onClick={() => { setDone(null); void load(); }}>{t("Book another slot")}</Button>
        </section>
      ) : (
        <form onSubmit={book} className="space-y-4 rounded-lg border bg-surface p-4 shadow-card" aria-label={t("Book a dock slot")}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs">{t("Day")}<Input type="date" min={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className="mt-1" /></label>
            <label className="text-xs">{t("Length")}
              <select value={slotsN} onChange={(e) => setSlotsN(Number(e.target.value))} className="mt-1 block h-9 rounded-md border bg-surface px-2 text-sm">{[1, 2, 3, 4].filter((n) => n * info.rules.slotMinutes <= 240).map((n) => <option key={n} value={n}>{n * info.rules.slotMinutes} min</option>)}</select>
            </label>
          </div>
          {slots.length === 0 ? <p className="text-sm text-muted-foreground">{t("No slots on this day. Try another day.")}</p> : (
            <ul className="flex flex-wrap gap-2" aria-label={t("Available slots")}>
              {slots.map((s) => (
                <li key={s.start}><button type="button" disabled={!s.free} aria-pressed={start === s.start} onClick={() => setStart(s.start)}
                  className={`h-9 rounded-md border px-3 text-sm tabular ${start === s.start ? "border-primary bg-primary text-primary-foreground" : "bg-surface"} ${s.free ? "" : "cursor-not-allowed opacity-40 line-through"}`}>{fmt(s.start, zone)}</button></li>
              ))}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {!info.carrier && <label className="text-xs">{t("Company / carrier")}<Input required value={f.carrier} onChange={set("carrier")} className={inp} /></label>}
            {info.direction === "both" && <label className="text-xs">{t("Purpose")}<select value={f.direction} onChange={set("direction")} className="mt-1 block h-9 w-full rounded-md border bg-surface px-2 text-sm"><option value="inbound">{t("Delivering goods")}</option><option value="outbound">{t("Collecting goods")}</option></select></label>}
            <label className="text-xs">{t("Contact name")}<Input value={f.contactName} onChange={set("contactName")} className={inp} /></label>
            <label className="text-xs">{t("Email")}<Input type="email" value={f.contactEmail} onChange={set("contactEmail")} className={inp} /></label>
            <label className="text-xs">{t("Phone")}<Input value={f.contactPhone} onChange={set("contactPhone")} className={inp} /></label>
            <label className="text-xs">{t("Truck plate")}<Input value={f.plate} onChange={set("plate")} className={inp} /></label>
            <label className="text-xs">{t("Pallets")}<Input inputMode="numeric" value={f.pallets} onChange={set("pallets")} className={inp} /></label>
            <label className="text-xs">{t("Your reference (PO / order)")}<Input value={f.ref} onChange={set("ref")} className={inp} /></label>
          </div>
          <Button type="submit" disabled={busy || !start || (!f.contactEmail && !f.contactPhone)}>{t("Book this slot")}</Button>
          {!f.contactEmail && !f.contactPhone && <p className="text-xs text-muted-foreground">{t("Give an email or a phone number.")}</p>}
        </form>
      )}

      <form onSubmit={doCancel} className="space-y-2 rounded-lg border bg-surface p-4 shadow-card" aria-label={t("Cancel a booking")}>
        <h2 className="text-sm font-semibold">{t("Cancel a booking")}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">{t("Booking number")}<Input required value={cancel.number} onChange={(e) => setCancel((c) => ({ ...c, number: e.target.value }))} className="mt-1 w-36 font-mono" /></label>
          <label className="text-xs">{t("Cancel code")}<Input required value={cancel.code} onChange={(e) => setCancel((c) => ({ ...c, code: e.target.value }))} className="mt-1 w-36 font-mono" /></label>
          <Button type="submit" variant="outline" size="sm" disabled={busy}>{t("Cancel booking")}</Button>
        </div>
        {cancelled && <p role="status" className="text-sm text-success-text">{t("Booking cancelled. The slot is free again.")}</p>}
      </form>
    </main>
  );
}
