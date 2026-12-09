import { randomBytes } from "node:crypto";
import type { Db, Tx } from "../db.js";
import { HttpError } from "../errors.js";

export interface DockSettings { timezone: string; openDays: number[]; openFrom: string; openTo: string; slotMinutes: number; leadHours: number; maxDaysAhead: number; graceMinutes: number; freeMinutes: number }
export const DEFAULTS: DockSettings = { timezone: "Europe/Rome", openDays: [1, 2, 3, 4, 5], openFrom: "08:00", openTo: "18:00", slotMinutes: 60, leadHours: 4, maxDaysAhead: 30, graceMinutes: 30, freeMinutes: 120 };
type Q = Pick<Db, "query"> | Pick<Tx, "query">;

export async function loadSettings(q: Q, tenantId: string, siteId: string): Promise<DockSettings> {
  const r = (await q.query(
    `SELECT timezone, open_days AS "openDays", to_char(open_from, 'HH24:MI') AS "openFrom", to_char(open_to, 'HH24:MI') AS "openTo", slot_minutes AS "slotMinutes", lead_hours AS "leadHours", max_days_ahead AS "maxDaysAhead", grace_minutes AS "graceMinutes", free_minutes AS "freeMinutes"
       FROM dock_settings WHERE tenant_id = $1 AND site_id = $2`, [tenantId, siteId])).rows[0];
  return r ?? DEFAULTS;
}

export interface Slot { start: string; end: string; freeDoors: number }

/**
 * Bookable windows on one local day. A slot is `slots` x slot_minutes long, starts on the slot grid, ends before closing, is far enough
 * ahead and not too far, and has at least one active dock door with no live booking overlapping it. Times are computed in the site's time zone.
 */
export async function slotsFor(q: Q, tenantId: string, siteId: string, s: DockSettings, date: string, slots = 1, enforce = true): Promise<Slot[]> {
  const minutes = s.slotMinutes * slots;
  const { rows } = await q.query(
    `WITH day AS (SELECT $3::date AS d),
          open AS (SELECT d + $4::time AS o, d + $5::time AS c FROM day WHERE extract(isodow FROM d)::int = ANY($6::int[])),
          cand AS (SELECT g AS local_start, (g AT TIME ZONE $7) AS start_at, (g + make_interval(mins => $8::int)) AS local_end
                     FROM open, generate_series(o, c - make_interval(mins => $8::int), make_interval(mins => $9::int)) g),
          doors AS (SELECT id FROM locations WHERE tenant_id = $1 AND site_id = $2 AND type = 'dock' AND status = 'active')
     SELECT to_char(c.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS start,
            to_char((c.local_end AT TIME ZONE $7) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "end",
            (SELECT count(*)::int FROM doors d WHERE NOT EXISTS (
               SELECT 1 FROM dock_appointments a WHERE a.door_id = d.id AND a.status IN ('scheduled','checked_in')
                  AND tstzrange(a.start_at, a.end_at) && tstzrange(c.start_at, (c.local_end AT TIME ZONE $7)))) AS "freeDoors"
       FROM cand c
      WHERE ($10::boolean = false OR (c.start_at >= now() + make_interval(hours => $11::int) AND c.start_at <= now() + make_interval(days => $12::int)))
      ORDER BY c.start_at`,
    [tenantId, siteId, date, s.openFrom, s.openTo, s.openDays, s.timezone, minutes, s.slotMinutes, enforce, s.leadHours, s.maxDaysAhead]);
  return rows as Slot[];
}

export interface Booking {
  tenantId: string; siteId: string; start: Date; minutes: number; direction: "inbound" | "outbound"; carrier: string; ref?: string | null;
  contactName?: string; contactEmail?: string; contactPhone?: string; plate?: string; driver?: string; pallets?: number; notes?: string;
  inboundId?: string | null; linkId?: string | null; bookedBy: "staff" | "carrier"; createdBy?: string | null; doorId?: string | null;
}

/** Next appointment number for the company: DOCK-0001, DOCK-0002... (the unique index settles two bookings at the same instant). */
async function nextNumber(tx: Tx, tenantId: string): Promise<string> {
  const n = (await tx.query("SELECT coalesce(max(substring(number FROM '^DOCK-(\\d+)$')::int), 0) + 1 AS n FROM dock_appointments WHERE tenant_id = $1", [tenantId])).rows[0].n as number;
  return `DOCK-${String(n).padStart(4, "0")}`;
}

/**
 * Books the least busy free door for the window, or the door asked for. Returns the number and, for a carrier booking, a cancel code
 * (only its hash is kept). Call inside `withTx`; a lost race for the same door moves on to the next free door.
 */
export async function bookWindow(tx: Tx, b: Booking): Promise<{ id: string; number: string; door: string; doorId: string; start: Date; end: Date; cancelCode: string | null }> {
  const end = new Date(b.start.getTime() + b.minutes * 60_000);
  const doors = (await tx.query(
    `SELECT l.id, l.code FROM locations l WHERE l.tenant_id = $1 AND l.site_id = $2 AND l.type = 'dock' AND l.status = 'active' AND ($5::uuid IS NULL OR l.id = $5::uuid)
        AND NOT EXISTS (SELECT 1 FROM dock_appointments a WHERE a.door_id = l.id AND a.status IN ('scheduled','checked_in') AND tstzrange(a.start_at, a.end_at) && tstzrange($3::timestamptz, $4::timestamptz))
      ORDER BY (SELECT count(*) FROM dock_appointments a WHERE a.door_id = l.id AND a.status IN ('scheduled','checked_in') AND a.start_at::date = $3::timestamptz::date), l.code`,
    [b.tenantId, b.siteId, b.start, end, b.doorId ?? null])).rows;
  if (!doors.length) throw new HttpError(409, "slot_taken", "That time is no longer free.");
  const cancelCode = b.bookedBy === "carrier" ? randomBytes(5).toString("hex").toUpperCase() : null;
  const { createHash } = await import("node:crypto");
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

/** A scheduled appointment that is later than the grace period is a no-show, and its door is free again. */
export async function sweepNoShows(q: Q, tenantId: string, siteId: string, graceMinutes: number): Promise<number> {
  const r = await q.query("UPDATE dock_appointments SET status = 'no_show' WHERE tenant_id = $1 AND site_id = $2 AND status = 'scheduled' AND start_at + make_interval(mins => $3::int) < now() RETURNING id", [tenantId, siteId, graceMinutes]);
  return r.rowCount ?? 0;
}
