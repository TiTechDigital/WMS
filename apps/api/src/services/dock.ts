import { createHash, randomBytes } from "node:crypto";
import { listTenantIds, runAsTenant, type Db, type Tx } from "../db.js";
import { HttpError } from "../errors.js";
import { emit } from "./automation.js";
import { dockStaffMail, sendMail } from "./mail.js";

/** Opening ranges per ISO weekday ("1" = Monday). A day with no entry is closed; two ranges leave a break between them. */
export type Hours = Record<string, [string, string][]>;
export interface DockSettings { timezone: string; hours: Hours; slotMinutes: number; leadHours: number; maxDaysAhead: number; graceMinutes: number; freeMinutes: number; notifyEmail: string; alertDetention: boolean }
const WEEK: Hours = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [["08:00", "18:00"] as [string, string]]]));
export const DEFAULTS: DockSettings = { timezone: "Europe/Rome", hours: WEEK, slotMinutes: 60, leadHours: 4, maxDaysAhead: 30, graceMinutes: 30, freeMinutes: 120, notifyEmail: "", alertDetention: true };
type Q = Pick<Db, "query"> | Pick<Tx, "query">;
export type Direction = "inbound" | "outbound";

export async function loadSettings(q: Q, tenantId: string, siteId: string): Promise<DockSettings> {
  const r = (await q.query(
    `SELECT timezone, day_hours AS hours, slot_minutes AS "slotMinutes", lead_hours AS "leadHours", max_days_ahead AS "maxDaysAhead", grace_minutes AS "graceMinutes", free_minutes AS "freeMinutes", notify_email AS "notifyEmail", alert_detention AS "alertDetention"
       FROM dock_settings WHERE tenant_id = $1 AND site_id = $2`, [tenantId, siteId])).rows[0];
  return r ? { ...r, hours: r.hours ?? {} } : DEFAULTS;
}

/** ISO weekday (1 = Monday) of a calendar date, independent of any time zone. */
export const isoWeekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

export interface Slot { start: string; end: string; freeDoors: number }

/**
 * Bookable windows on one local day. A slot is `slots` x slot_minutes long and starts on a grid that restarts at the beginning of each
 * opening range, ends before that range closes, avoids closures and holidays, is far enough ahead and not too far, and has at least one
 * active dock door (for this direction) with no live booking overlapping it. Times are computed in the site's time zone.
 */
export async function slotsFor(q: Q, tenantId: string, siteId: string, s: DockSettings, date: string, slots = 1, enforce = true, direction: Direction | null = null): Promise<Slot[]> {
  const ranges = s.hours[String(isoWeekday(date))] ?? [];
  if (!ranges.length) return [];
  const minutes = s.slotMinutes * slots;
  const { rows } = await q.query(
    `WITH r AS (SELECT * FROM unnest($4::time[], $5::time[]) AS r(o, c)),
          cand AS (SELECT g AS local_start, (g AT TIME ZONE $6) AS start_at, (g + make_interval(mins => $7::int)) AS local_end
                     FROM r, generate_series($3::date + r.o, $3::date + r.c - make_interval(mins => $7::int), make_interval(mins => $8::int)) g),
          doors AS (SELECT l.id FROM locations l LEFT JOIN dock_doors dd ON dd.location_id = l.id
                     WHERE l.tenant_id = $1 AND l.site_id = $2 AND l.type = 'dock' AND l.status = 'active' AND ($12::text IS NULL OR coalesce(dd.direction, 'both') IN ('both', $12::text)))
     SELECT to_char(c.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS start,
            to_char((c.local_end AT TIME ZONE $6) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "end",
            (SELECT count(*)::int FROM doors d WHERE NOT EXISTS (
               SELECT 1 FROM dock_appointments a WHERE a.door_id = d.id AND a.status IN ('scheduled','checked_in')
                  AND tstzrange(a.start_at, a.end_at) && tstzrange(c.start_at, (c.local_end AT TIME ZONE $6)))) AS "freeDoors"
       FROM cand c
      WHERE ($9::boolean = false OR (c.start_at >= now() + make_interval(hours => $10::int) AND c.start_at <= now() + make_interval(days => $11::int)))
        AND NOT EXISTS (SELECT 1 FROM dock_closures x WHERE x.tenant_id = $1 AND x.site_id = $2 AND x.day = $3::date
                          AND (x.from_time IS NULL OR (c.local_start::time < x.to_time AND c.local_end::time > x.from_time)))
      ORDER BY c.start_at`,
    [tenantId, siteId, date, ranges.map((x) => x[0]), ranges.map((x) => x[1]), s.timezone, minutes, s.slotMinutes, enforce, s.leadHours, s.maxDaysAhead, direction]);
  return rows as Slot[];
}

export interface Booking {
  tenantId: string; siteId: string; start: Date; minutes: number; direction: Direction; carrier: string; ref?: string | null;
  contactName?: string; contactEmail?: string; contactPhone?: string; plate?: string; driver?: string; pallets?: number; notes?: string;
  inboundId?: string | null; linkId?: string | null; bookedBy: "staff" | "carrier"; createdBy?: string | null; doorId?: string | null;
}

/** Whether a door may serve a direction (a door reserved for the other direction may not). */
export async function doorServes(q: Q, tenantId: string, doorId: string, direction: Direction): Promise<boolean> {
  const d = (await q.query("SELECT direction FROM dock_doors WHERE location_id = $1 AND tenant_id = $2", [doorId, tenantId])).rows[0]?.direction as string | undefined;
  return !d || d === "both" || d === direction;
}

/** Next appointment number for the company: DOCK-0001, DOCK-0002... (the unique index settles two bookings at the same instant). */
async function nextNumber(tx: Tx, tenantId: string): Promise<string> {
  const n = (await tx.query("SELECT coalesce(max(substring(number FROM '^DOCK-(\\d+)$')::int), 0) + 1 AS n FROM dock_appointments WHERE tenant_id = $1", [tenantId])).rows[0].n as number;
  return `DOCK-${String(n).padStart(4, "0")}`;
}

/**
 * Books the least busy free door that serves the direction, or the door asked for. Returns the number and, for a carrier booking, a cancel
 * code (only its hash is kept). Call inside `withTx`; a lost race for the same door moves on to the next free door.
 */
export async function bookWindow(tx: Tx, b: Booking): Promise<{ id: string; number: string; door: string; doorId: string; start: Date; end: Date; cancelCode: string | null }> {
  const end = new Date(b.start.getTime() + b.minutes * 60_000);
  if (b.doorId && !(await doorServes(tx, b.tenantId, b.doorId, b.direction))) throw new HttpError(422, "door_direction", `That door is reserved for ${b.direction === "inbound" ? "outbound" : "inbound"} trucks.`);
  const doors = (await tx.query(
    `SELECT l.id, l.code FROM locations l LEFT JOIN dock_doors dd ON dd.location_id = l.id
      WHERE l.tenant_id = $1 AND l.site_id = $2 AND l.type = 'dock' AND l.status = 'active' AND ($5::uuid IS NULL OR l.id = $5::uuid) AND coalesce(dd.direction, 'both') IN ('both', $6::text)
        AND NOT EXISTS (SELECT 1 FROM dock_appointments a WHERE a.door_id = l.id AND a.status IN ('scheduled','checked_in') AND tstzrange(a.start_at, a.end_at) && tstzrange($3::timestamptz, $4::timestamptz))
      ORDER BY (SELECT count(*) FROM dock_appointments a WHERE a.door_id = l.id AND a.status IN ('scheduled','checked_in') AND a.start_at::date = $3::timestamptz::date), l.code`,
    [b.tenantId, b.siteId, b.start, end, b.doorId ?? null, b.direction])).rows;
  if (!doors.length) throw new HttpError(409, "slot_taken", "That time is no longer free.");
  const cancelCode = b.bookedBy === "carrier" ? randomBytes(5).toString("hex").toUpperCase() : null;
  for (const d of doors) {
    await tx.query("SAVEPOINT book");
    try {
      const number = await nextNumber(tx, b.tenantId);
      const r = await tx.query(
        `INSERT INTO dock_appointments(tenant_id, site_id, number, door_id, direction, carrier, ref, start_at, end_at, created_by, booked_by, link_id, contact_name, contact_email, contact_phone, plate, driver, pallets, notes, inbound_id, cancel_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
        [b.tenantId, b.siteId, number, d.id, b.direction, b.carrier, b.ref ?? null, b.start, end, b.createdBy ?? null, b.bookedBy, b.linkId ?? null, b.contactName ?? "", b.contactEmail ?? "", b.contactPhone ?? "", b.plate ?? "", b.driver ?? "", b.pallets ?? 0, b.notes ?? "", b.inboundId ?? null, cancelCode ? createHash("sha256").update(cancelCode).digest("hex") : null]);
      await tx.query("RELEASE SAVEPOINT book");
      return { id: r.rows[0].id, number, door: d.code, doorId: d.id, start: b.start, end, cancelCode };
    } catch (e) {
      await tx.query("ROLLBACK TO SAVEPOINT book");
      const code = (e as { code?: string }).code;
      if (code === "23P01" || code === "23505") continue; // another booking took the door or the number: try the next one
      throw e;
    }
  }
  throw new HttpError(409, "slot_taken", "That time is no longer free.");
}

/** Easter Sunday (Gregorian, Meeus/Jones/Butcher) as a [month, day]. */
function easter(year: number): [number, number] {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}
/** Italian public holidays of a year: the fixed ones and Easter Monday. */
export function italianHolidays(year: number): { day: string; label: string }[] {
  const iso = (m: number, d: number) => `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const [em, ed] = easter(year);
  const monday = new Date(Date.UTC(year, em - 1, ed + 1));
  return [
    [1, 1, "Capodanno"], [1, 6, "Epifania"], [4, 25, "Festa della Liberazione"], [5, 1, "Festa del Lavoro"], [6, 2, "Festa della Repubblica"],
    [8, 15, "Ferragosto"], [11, 1, "Ognissanti"], [12, 8, "Immacolata Concezione"], [12, 25, "Natale"], [12, 26, "Santo Stefano"],
  ].map(([m, d, label]) => ({ day: iso(m as number, d as number), label: label as string })).concat([{ day: iso(monday.getUTCMonth() + 1, monday.getUTCDate()), label: "Lunedì dell'Angelo" }]).sort((x, y) => x.day.localeCompare(y.day));
}

/**
 * Housekeeping and alerts for one site, safe to call as often as you like (each row is changed once):
 *  - a scheduled booking later than the grace period becomes a no-show (its door is free again) and raises `dock.no_show`;
 *  - a truck that has been on site longer than the free time raises `dock.detention` once.
 * Both queue an automation event and, if the site has a team address and mail is set up, tell the team.
 */
export async function dockAlerts(db: Db | Tx, tenantId: string, siteId: string, log: { warn: (o: unknown, msg?: string) => void } = console as never): Promise<{ noShows: number; detentions: number }> {
  const s = await loadSettings(db, tenantId, siteId);
  const missed = (await db.query("UPDATE dock_appointments SET status = 'no_show' WHERE tenant_id = $1 AND site_id = $2 AND status = 'scheduled' AND start_at + make_interval(mins => $3::int) < now() RETURNING number, carrier, start_at", [tenantId, siteId, s.graceMinutes])).rows;
  const over = s.alertDetention ? (await db.query(
    `UPDATE dock_appointments SET detention_alerted_at = now() WHERE tenant_id = $1 AND site_id = $2 AND status = 'checked_in' AND completed_at IS NULL AND detention_alerted_at IS NULL AND checked_in_at + make_interval(mins => $3::int) < now()
       RETURNING number, carrier, plate, round(extract(epoch FROM (now() - checked_in_at)) / 60)::int AS minutes`, [tenantId, siteId, s.freeMinutes])).rows : [];
  for (const m of missed) {
    await emit(db, tenantId, "dock.no_show", { number: m.number, carrier: m.carrier, start: new Date(m.start_at).toISOString() });
    if (s.notifyEmail) void sendMail({ to: s.notifyEmail, ...dockStaffMail({ kind: "no_show", number: m.number, carrier: m.carrier }) }, log);
  }
  for (const d of over) {
    await emit(db, tenantId, "dock.detention", { number: d.number, carrier: d.carrier, plate: d.plate, minutesOnSite: d.minutes, freeMinutes: s.freeMinutes });
    if (s.notifyEmail) void sendMail({ to: s.notifyEmail, ...dockStaffMail({ kind: "detention", number: d.number, carrier: d.carrier, plate: d.plate, minutes: d.minutes, free: s.freeMinutes }) }, log);
  }
  return { noShows: missed.length, detentions: over.length };
}

/** The background pass: every site that has dock appointments, in every company. */
export async function dockAlertsAll(db: Db, log?: { warn: (o: unknown, msg?: string) => void }): Promise<number> {
  let n = 0;
  for (const t of await listTenantIds(db)) {
    n += await runAsTenant(t, async () => {
      const sites = (await db.query("SELECT DISTINCT site_id FROM dock_appointments WHERE tenant_id = $1 AND status IN ('scheduled','checked_in')", [t])).rows;
      let c = 0;
      for (const s of sites) { const r = await dockAlerts(db, t, s.site_id, log); c += r.noShows + r.detentions; }
      return c;
    });
  }
  return n;
}
