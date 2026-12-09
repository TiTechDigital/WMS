import type { FastifyInstance } from "fastify";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { runAsTenant, withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { emit } from "../services/automation.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { localeOf } from "../i18n.js";
import { dockBookingMail, dockStaffMail, sendMail } from "../services/mail.js";
import { config } from "../config.js";
import { bookWindow, dockAlerts, doorServes, isoWeekday, italianHolidays, loadSettings, slotsFor, type Direction, type DockSettings } from "../services/dock.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Date_ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const Range = z.tuple([Time, Time]).refine(([f, t0]) => t0 > f, "Closing time must be after opening time.");
const Settings = z.object({
  timezone: z.string().refine((z0) => { try { new Intl.DateTimeFormat("en", { timeZone: z0 }); return true; } catch { return false; } }, "Unknown time zone"),
  /** Opening ranges per ISO weekday; a day left out is closed. Ranges of one day must not overlap. */
  hours: z.record(z.string().regex(/^[1-7]$/), z.array(Range).max(4)).refine((h) => Object.values(h).every((rs) => { const o = [...rs].sort((x, y) => x[0].localeCompare(y[0])); return o.every((r, i) => i === 0 || r[0] >= o[i - 1][1]); }), "Opening ranges of a day must not overlap."),
  slotMinutes: z.number().int().min(15).max(240), leadHours: z.number().int().min(0).max(720), maxDaysAhead: z.number().int().min(1).max(365),
  graceMinutes: z.number().int().min(0).max(600), freeMinutes: z.number().int().min(0).max(1440),
  notifyEmail: z.string().trim().email().max(160).or(z.literal("")).default(""), alertDetention: z.boolean().default(true),
});
const Contact = { contactName: z.string().trim().max(120).default(""), contactEmail: z.string().trim().email().max(160).or(z.literal("")).default(""), contactPhone: z.string().trim().max(40).default("") };
const Load = { plate: z.string().trim().max(20).default(""), driver: z.string().trim().max(80).default(""), pallets: z.number().int().min(0).max(1000).default(0), ref: z.string().trim().max(60).optional(), notes: z.string().trim().max(300).default("") };
const StaffBook = z.object({ start: z.coerce.date(), slots: z.number().int().min(1).max(4).default(1), direction: z.enum(["inbound", "outbound"]), carrier: z.string().trim().min(1).max(80), doorId: Id.optional(), inboundNumber: z.string().trim().max(40).optional(), ...Contact, ...Load });
const PublicBook = z.object({ start: z.coerce.date(), slots: z.number().int().min(1).max(4).default(1), direction: z.enum(["inbound", "outbound"]).optional(), carrier: z.string().trim().max(80).default(""), ...Contact, ...Load });

/** A local day in the site's zone as the person reads it, for the confirmation mail. */
function when(start: Date, end: Date, zone: string) {
  const f = (o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...o }).format(d);
  return { date: f({ day: "2-digit", month: "2-digit", year: "numeric" }, start), from: f({ hour: "2-digit", minute: "2-digit" }, start), to: f({ hour: "2-digit", minute: "2-digit" }, end) };
}
const localDate = (start: Date, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(start);

/** The window must be one the rules offer: on the grid, open, ahead enough and with a free door. */
async function checkRules(tx: Pick<Tx, "query">, tenantId: string, siteId: string, s: DockSettings, start: Date, slots: number, direction: Direction) {
  const offered = await slotsFor(tx, tenantId, siteId, s, localDate(start, s.timezone), slots, true, direction);
  const hit = offered.find((o) => new Date(o.start).getTime() === start.getTime());
  if (!hit) throw new HttpError(422, "slot_not_offered", "That time is not available for booking. Pick one of the offered slots.");
  if (hit.freeDoors === 0) throw new HttpError(409, "slot_taken", "That time is no longer free.");
}

export function dockYardRoutes(app: FastifyInstance, db: Db) {
  const siteName = async (q: Pick<Db, "query">, tenantId: string, siteId: string) => (await q.query("SELECT s.name, t.name AS company FROM sites s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1 AND s.tenant_id = $2", [siteId, tenantId])).rows[0] as { name: string; company: string };

  /* ───────── rules ───────── */
  app.get("/sites/:siteId/dock-settings", async (req) => {
    const u = requireAuth(req); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    return { settings: await loadSettings(db, u.tenantId, siteId), mailConfigured: Boolean(config.resendApiKey) };
  });
  app.put("/sites/:siteId/dock-settings", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const s = Settings.parse(req.body);
    const hours = Object.fromEntries(Object.entries(s.hours).filter(([, r]) => r.length).map(([d, r]) => [d, [...r].sort((x, y) => x[0].localeCompare(y[0]))]));
    const days = Object.keys(hours).map(Number).sort();
    const first = days.length ? hours[String(days[0])][0] : ["08:00", "18:00"];
    await db.query(
      `INSERT INTO dock_settings(site_id, tenant_id, timezone, open_days, open_from, open_to, day_hours, slot_minutes, lead_hours, max_days_ahead, grace_minutes, free_minutes, notify_email, alert_detention)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (site_id) DO UPDATE SET timezone = $3, open_days = $4, open_from = $5, open_to = $6, day_hours = $7, slot_minutes = $8, lead_hours = $9, max_days_ahead = $10, grace_minutes = $11, free_minutes = $12, notify_email = $13, alert_detention = $14, updated_at = now()`,
      [siteId, u.tenantId, s.timezone, days, first[0], first[1], JSON.stringify(hours), s.slotMinutes, s.leadHours, s.maxDaysAhead, s.graceMinutes, s.freeMinutes, s.notifyEmail, s.alertDetention]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "dock.settings", entity: siteId });
    return { settings: { ...s, hours } };
  });

  /* ───────── closures and holidays ───────── */
  app.get("/sites/:siteId/dock-closures", async (req) => {
    const u = requireAuth(req); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const { from } = z.object({ from: Date_.optional() }).parse(req.query);
    const { rows } = await db.query(`SELECT id, to_char(day, 'YYYY-MM-DD') AS day, label, to_char(from_time, 'HH24:MI') AS "from", to_char(to_time, 'HH24:MI') AS "to" FROM dock_closures WHERE tenant_id = $1 AND site_id = $2 AND day >= coalesce($3::date, current_date - 1) ORDER BY day, from_time NULLS FIRST LIMIT 500`, [u.tenantId, siteId, from ?? null]);
    return { closures: rows };
  });
  app.post("/sites/:siteId/dock-closures", async (req, reply) => {
    const u = requirePermission(req, "dock.manage"); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const b = z.object({ day: Date_, label: z.string().trim().max(80).default(""), from: Time.optional(), to: Time.optional() }).refine((x) => (x.from === undefined) === (x.to === undefined) && (x.from === undefined || x.to! > x.from), "Give both times, the end after the start, or neither for the whole day.").parse(req.body);
    try {
      const id = (await db.query("INSERT INTO dock_closures(tenant_id, site_id, day, label, from_time, to_time) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [u.tenantId, siteId, b.day, b.label, b.from ?? null, b.to ?? null])).rows[0].id as string;
      return reply.code(201).send({ id });
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_closure", "That day is already closed."); throw e; }
  });
  /** Adds a country's public holidays for a year as whole-day closures (days already closed are left alone). Italy only for now. */
  app.post("/sites/:siteId/dock-closures/holidays", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const b = z.object({ year: z.number().int().min(2024).max(2100), country: z.literal("IT").default("IT") }).parse(req.body);
    let added = 0;
    for (const h of italianHolidays(b.year)) {
      const r = await db.query("INSERT INTO dock_closures(tenant_id, site_id, day, label) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [u.tenantId, siteId, h.day, h.label]);
      added += r.rowCount ?? 0;
    }
    return { added };
  });
  app.delete("/sites/:siteId/dock-closures/:id", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId, id } = Site.extend({ id: Id }).parse(req.params); requireSite(u, siteId);
    const r = await db.query("DELETE FROM dock_closures WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [id, u.tenantId, siteId]);
    if (!r.rowCount) throw notFound("Closure");
    return { ok: true };
  });

  /* ───────── doors: which direction each serves ───────── */
  app.get("/sites/:siteId/dock-doors", async (req) => {
    const u = requireAuth(req); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const { rows } = await db.query(`SELECT l.id, l.code, l.status, coalesce(d.direction, 'both') AS direction FROM locations l LEFT JOIN dock_doors d ON d.location_id = l.id WHERE l.tenant_id = $1 AND l.site_id = $2 AND l.type = 'dock' ORDER BY l.code`, [u.tenantId, siteId]);
    return { doors: rows };
  });
  app.put("/sites/:siteId/dock-doors/:id", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId, id } = Site.extend({ id: Id }).parse(req.params); requireSite(u, siteId);
    const { direction } = z.object({ direction: z.enum(["both", "inbound", "outbound"]) }).parse(req.body);
    if (!(await db.query("SELECT 1 FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3 AND type = 'dock'", [id, u.tenantId, siteId])).rowCount) throw notFound("Dock door");
    await db.query("INSERT INTO dock_doors(location_id, tenant_id, site_id, direction) VALUES ($1,$2,$3,$4) ON CONFLICT (location_id) DO UPDATE SET direction = $4", [id, u.tenantId, siteId, direction]);
    return { direction };
  });

  /* ───────── slots and booking by staff ───────── */
  app.get("/sites/:siteId/dock-slots", async (req) => {
    const u = requireAuth(req); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const q = z.object({ date: Date_, slots: z.coerce.number().int().min(1).max(4).default(1), direction: z.enum(["inbound", "outbound"]).optional() }).parse(req.query);
    const s = await loadSettings(db, u.tenantId, siteId);
    return { slots: await slotsFor(db, u.tenantId, siteId, s, q.date, q.slots, true, q.direction ?? null), slotMinutes: s.slotMinutes, timezone: s.timezone };
  });

  /** Staff book a window; the door is chosen for them unless they name one. Staff may book outside the carrier rules (hours, notice), but never a taken door. */
  app.post("/sites/:siteId/dock-bookings", async (req, reply) => {
    const u = requirePermission(req, "dock.manage"); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const b = StaffBook.parse(req.body);
    const s = await loadSettings(db, u.tenantId, siteId);
    const out = await withTx(db, async (tx) => {
      let inboundId: string | null = null;
      if (b.inboundNumber) {
        const i = (await tx.query("SELECT id FROM inbound_orders WHERE number = $1 AND tenant_id = $2 AND site_id = $3", [b.inboundNumber, u.tenantId, siteId])).rows[0];
        if (!i) throw notFound("Inbound order");
        inboundId = i.id;
      }
      const r = await bookWindow(tx, { tenantId: u.tenantId, siteId, start: b.start, minutes: s.slotMinutes * b.slots, direction: b.direction, carrier: b.carrier, ref: b.ref ?? b.inboundNumber ?? null, contactName: b.contactName, contactEmail: b.contactEmail, contactPhone: b.contactPhone, plate: b.plate, driver: b.driver, pallets: b.pallets, notes: b.notes, inboundId, bookedBy: "staff", createdBy: u.id, doorId: b.doorId ?? null });
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "dock.booked", entity: r.number, details: { door: r.door, carrier: b.carrier } });
      return r;
    });
    return reply.code(201).send({ id: out.id, number: out.number, door: out.door, start: out.start, end: out.end });
  });

  /** Move a booking to another window: same door if it is free, otherwise another free door. */
  app.post("/sites/:siteId/dock-appointments/:id/reschedule", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId, id } = Site.extend({ id: Id }).parse(req.params); requireSite(u, siteId);
    const b = z.object({ start: z.coerce.date(), slots: z.number().int().min(1).max(4).default(1) }).parse(req.body);
    const s = await loadSettings(db, u.tenantId, siteId);
    return withTx(db, async (tx) => {
      const a = (await tx.query("SELECT * FROM dock_appointments WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!a) throw notFound("Appointment");
      if (a.status !== "scheduled") throw conflict("wrong_status", "Only a scheduled appointment can be moved.");
      // Release the old window first so the appointment does not collide with itself, then book the new one and carry the details over.
      await tx.query("UPDATE dock_appointments SET status = 'cancelled' WHERE id = $1", [id]);
      const r = await bookWindow(tx, { tenantId: u.tenantId, siteId, start: b.start, minutes: s.slotMinutes * b.slots, direction: a.direction, carrier: a.carrier, ref: a.ref, contactName: a.contact_name, contactEmail: a.contact_email, contactPhone: a.contact_phone, plate: a.plate, driver: a.driver, pallets: a.pallets, notes: a.notes, inboundId: a.inbound_id, linkId: a.link_id, bookedBy: a.booked_by, createdBy: u.id });
      await tx.query("UPDATE dock_appointments SET notes = trim(both ' ' from notes || ' (moved from ' || $2 || ')') WHERE id = $1", [r.id, a.number]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "dock.rescheduled", entity: r.number, details: { from: a.number } });
      return { id: r.id, number: r.number, door: r.door, start: r.start, end: r.end, cancelCode: r.cancelCode };
    });
  });

  /* ───────── yard ───────── */
  const ONE = Site.extend({ id: Id });
  /** The truck is at the gate. A booking marked no-show can still be accepted if its door is free. */
  app.post("/sites/:siteId/dock-appointments/:id/check-in", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId, id } = ONE.parse(req.params); requireSite(u, siteId);
    const b = z.object({ plate: z.string().trim().max(20).optional(), driver: z.string().trim().max(80).optional(), trailer: z.string().trim().max(30).optional(), yardSpot: z.string().trim().max(30).optional() }).parse(req.body ?? {});
    return withTx(db, async (tx) => {
      const a = (await tx.query("SELECT number, status FROM dock_appointments WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!a) throw notFound("Appointment");
      if (a.status !== "scheduled" && a.status !== "no_show") throw conflict("wrong_status", `A ${a.status.replace("_", " ")} appointment cannot be checked in.`);
      try {
        await tx.query("UPDATE dock_appointments SET status = 'checked_in', checked_in_at = now(), plate = coalesce($2, plate), driver = coalesce($3, driver), trailer = coalesce($4, trailer), yard_spot = coalesce($5, yard_spot) WHERE id = $1", [id, b.plate ?? null, b.driver ?? null, b.trailer ?? null, b.yardSpot ?? null]);
      } catch (e) { if ((e as { code?: string }).code === "23P01") throw conflict("door_booked", "Its door has been given to another booking."); throw e; }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "dock.checked_in", entity: a.number });
      return { status: "checked_in" };
    });
  });
  /** The truck is backed onto its door; unloading or loading starts. A different free door can be chosen. */
  app.post("/sites/:siteId/dock-appointments/:id/dock", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId, id } = ONE.parse(req.params); requireSite(u, siteId);
    const b = z.object({ doorId: Id.optional() }).parse(req.body ?? {});
    return withTx(db, async (tx) => {
      const a = (await tx.query("SELECT number, status, docked_at, direction FROM dock_appointments WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!a) throw notFound("Appointment");
      if (a.status !== "checked_in") throw conflict("wrong_status", "The truck has to be checked in at the gate first.");
      if (a.docked_at) throw conflict("already_docked", "This truck is already at its door.");
      if (b.doorId) {
        const d = (await tx.query("SELECT type, status FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [b.doorId, u.tenantId, siteId])).rows[0];
        if (!d || d.type !== "dock" || d.status !== "active") throw new HttpError(422, "not_a_dock", "That is not an active dock door.");
        if (!(await doorServes(tx, u.tenantId, b.doorId, a.direction))) throw new HttpError(422, "door_direction", "That door is reserved for the other direction.");
        try { await tx.query("UPDATE dock_appointments SET door_id = $2 WHERE id = $1", [id, b.doorId]); }
        catch (e) { if ((e as { code?: string }).code === "23P01") throw conflict("door_booked", "That door is booked in this window."); throw e; }
      }
      await tx.query("UPDATE dock_appointments SET docked_at = now() WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "dock.docked", entity: a.number });
      return { status: "checked_in", dockedAt: new Date().toISOString() };
    });
  });

  /** Today's yard: who is expected, who waits at the gate, who is at a door, who has left. Late and waiting times in minutes. */
  app.get("/sites/:siteId/dock-yard", async (req) => {
    const u = requireAuth(req); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const s = await loadSettings(db, u.tenantId, siteId);
    await dockAlerts(db, u.tenantId, siteId, req.log);
    const date = z.object({ date: Date_.optional() }).parse(req.query).date ?? localDate(new Date(), s.timezone);
    const { rows } = await db.query(
      `SELECT a.id, a.number, l.code AS door, a.direction, a.carrier, a.ref, a.start_at AS start, a.end_at AS "end", a.status, a.plate, a.driver, a.trailer, a.yard_spot AS "yardSpot", a.pallets, a.contact_name AS "contactName", a.contact_phone AS "contactPhone",
              a.booked_by AS "bookedBy", a.detention_alerted_at AS "detentionAlertedAt", a.checked_in_at AS "checkedInAt", a.docked_at AS "dockedAt", a.completed_at AS "completedAt", i.number AS inbound,
              CASE WHEN a.checked_in_at IS NOT NULL THEN round(extract(epoch FROM (coalesce(a.docked_at, now()) - a.checked_in_at)) / 60)::int END AS "waitMin",
              CASE WHEN a.checked_in_at IS NOT NULL THEN round(extract(epoch FROM (coalesce(a.completed_at, now()) - a.checked_in_at)) / 60)::int END AS "onSiteMin",
              CASE WHEN a.checked_in_at IS NOT NULL THEN round(extract(epoch FROM (a.checked_in_at - a.start_at)) / 60)::int END AS "lateMin"
         FROM dock_appointments a JOIN locations l ON l.id = a.door_id LEFT JOIN inbound_orders i ON i.id = a.inbound_id
        WHERE a.tenant_id = $1 AND a.site_id = $2 AND (a.start_at AT TIME ZONE $3)::date = $4::date
           OR (a.tenant_id = $1 AND a.site_id = $2 AND a.status = 'checked_in' AND a.completed_at IS NULL)
        ORDER BY a.start_at, l.code`, [u.tenantId, siteId, s.timezone, date]);
    const by = (f: (r: Record<string, unknown>) => boolean) => rows.filter(f);
    return {
      date, freeMinutes: s.freeMinutes,
      expected: by((r) => r.status === "scheduled"),
      atGate: by((r) => r.status === "checked_in" && !r.dockedAt),
      atDoor: by((r) => r.status === "checked_in" && !!r.dockedAt),
      done: by((r) => r.status === "completed"),
      missed: by((r) => r.status === "no_show" || r.status === "cancelled"),
    };
  });

  /** Reliability and time on site over the last N days, per carrier. Detention = minutes on site beyond the free time. */
  app.get("/sites/:siteId/dock-metrics", async (req) => {
    const u = requireAuth(req); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const s = await loadSettings(db, u.tenantId, siteId);
    await dockAlerts(db, u.tenantId, siteId, req.log);
    const rows = (await db.query(
      `SELECT carrier,
              count(*)::int AS booked,
              count(*) FILTER (WHERE status = 'completed')::int AS completed,
              count(*) FILTER (WHERE status = 'no_show')::int AS "noShows",
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE checked_in_at IS NOT NULL)::int AS arrived,
              count(*) FILTER (WHERE checked_in_at IS NOT NULL AND checked_in_at <= start_at + make_interval(mins => $3::int))::int AS "onTime",
              coalesce(round(avg(extract(epoch FROM (docked_at - checked_in_at)) / 60) FILTER (WHERE docked_at IS NOT NULL))::int, 0) AS "avgWaitMin",
              coalesce(round(avg(extract(epoch FROM (completed_at - checked_in_at)) / 60) FILTER (WHERE completed_at IS NOT NULL AND checked_in_at IS NOT NULL))::int, 0) AS "avgOnSiteMin",
              coalesce(sum(greatest(0, round(extract(epoch FROM (completed_at - checked_in_at)) / 60) - $4::int)) FILTER (WHERE completed_at IS NOT NULL AND checked_in_at IS NOT NULL), 0)::int AS "detentionMin",
              coalesce(sum(extract(epoch FROM (end_at - start_at)) / 60) FILTER (WHERE status IN ('completed','checked_in')), 0)::int AS "bookedMin"
         FROM dock_appointments WHERE tenant_id = $1 AND site_id = $2 AND start_at >= now() - make_interval(days => $5::int) AND start_at <= now() AND status <> 'scheduled'
        GROUP BY carrier ORDER BY booked DESC, carrier`, [u.tenantId, siteId, s.graceMinutes, s.freeMinutes, days])).rows;
    const doors = (await db.query("SELECT count(*)::int AS n FROM locations WHERE tenant_id = $1 AND site_id = $2 AND type = 'dock' AND status = 'active'", [u.tenantId, siteId])).rows[0].n as number;
    const sum = (k: string) => rows.reduce((t, r) => t + (r[k] as number), 0);
    const arrived = sum("arrived"), booked = sum("booked");
    const toMin = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
    const openMinPerWeek = Object.values(s.hours).reduce((t0, rs) => t0 + rs.reduce((t1, [f, t2]) => t1 + toMin(t2) - toMin(f), 0), 0);
    const openMin = (openMinPerWeek * days) / 7;
    return {
      days, doors,
      totals: { booked, completed: sum("completed"), noShows: sum("noShows"), cancelled: sum("cancelled"), arrived, onTimePct: arrived ? Math.round((sum("onTime") / arrived) * 100) : null, noShowPct: booked ? Math.round((sum("noShows") / booked) * 100) : null, detentionMin: sum("detentionMin"),
        utilisationPct: doors && openMin ? Math.min(100, Math.round((sum("bookedMin") / (doors * openMin)) * 100)) : null },
      carriers: rows,
    };
  });

  /* ───────── booking links for carriers ───────── */
  app.get("/sites/:siteId/dock-links", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT l.id, l.label, l.carrier, l.direction, l.active, l.max_open AS "maxOpen", l.created_at AS "createdAt", l.last_used_at AS "lastUsedAt",
              (SELECT count(*)::int FROM dock_appointments a WHERE a.link_id = l.id AND a.status = 'scheduled' AND a.start_at > now()) AS open
         FROM dock_links l WHERE l.tenant_id = $1 AND l.site_id = $2 ORDER BY l.created_at DESC`, [u.tenantId, siteId]);
    return { links: rows };
  });
  /** The secret is shown once: `token` is `<id>.<secret>`, the page address is /book/<token>. */
  app.post("/sites/:siteId/dock-links", async (req, reply) => {
    const u = requirePermission(req, "dock.manage"); const { siteId } = Site.parse(req.params); requireSite(u, siteId);
    const b = z.object({ label: z.string().trim().min(1).max(80), carrier: z.string().trim().max(80).default(""), direction: z.enum(["inbound", "outbound", "both"]).default("both"), maxOpen: z.number().int().min(1).max(500).default(20) }).parse(req.body);
    const secret = randomBytes(24).toString("base64url");
    const id = (await db.query("INSERT INTO dock_links(tenant_id, site_id, label, carrier, direction, secret_hash, max_open, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [u.tenantId, siteId, b.label, b.carrier, b.direction, sha(secret), b.maxOpen, u.id])).rows[0].id as string;
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "dock.link_created", entity: b.label });
    return reply.code(201).send({ id, token: `${id}.${secret}` });
  });
  app.post("/sites/:siteId/dock-links/:id/active", async (req) => {
    const u = requirePermission(req, "dock.manage"); const { siteId, id } = ONE.parse(req.params); requireSite(u, siteId);
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    const r = await db.query("UPDATE dock_links SET active = $4 WHERE id = $1 AND tenant_id = $2 AND site_id = $3 RETURNING label", [id, u.tenantId, siteId, active]);
    if (!r.rowCount) throw notFound("Link");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: active ? "dock.link_on" : "dock.link_off", entity: r.rows[0].label });
    return { active };
  });

  /* ───────── the public booking page: no account, only the link ───────── */
  async function viaLink(token: string) {
    const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,100})$/.exec(token);
    const l = m ? (await db.query("SELECT * FROM auth_dock_link($1)", [m[1]])).rows[0] : null;
    if (!l || !same(sha(m![2]), l.secret_hash)) throw new HttpError(404, "bad_link", "This booking link is not valid.");
    if (!l.active) throw new HttpError(403, "link_off", "This booking link has been switched off. Ask the warehouse for a new one.");
    return l as { id: string; tenant_id: string; site_id: string; label: string; carrier: string; direction: string; max_open: number };
  }
  const P = z.object({ token: z.string().min(40).max(200) });

  app.get("/public/dock/:token", async (req) => {
    const l = await viaLink(P.parse(req.params).token);
    return runAsTenant(l.tenant_id, async () => {
      const s = await loadSettings(db, l.tenant_id, l.site_id);
      const n = await siteName(db, l.tenant_id, l.site_id);
      return { company: n.company, site: n.name, carrier: l.carrier, direction: l.direction, rules: { slotMinutes: s.slotMinutes, hours: s.hours, leadHours: s.leadHours, maxDaysAhead: s.maxDaysAhead, timezone: s.timezone } };
    });
  });
  app.get("/public/dock/:token/slots", async (req) => {
    const l = await viaLink(P.parse(req.params).token);
    const q = z.object({ date: Date_, slots: z.coerce.number().int().min(1).max(4).default(1), direction: z.enum(["inbound", "outbound"]).optional() }).parse(req.query);
    const dir = (l.direction === "both" ? q.direction : l.direction) as Direction | undefined;
    return runAsTenant(l.tenant_id, async () => {
      const s = await loadSettings(db, l.tenant_id, l.site_id);
      // A visitor sees whether a time is free, never how many doors there are.
      return { slots: (await slotsFor(db, l.tenant_id, l.site_id, s, q.date, q.slots, true, dir ?? null)).map((o) => ({ start: o.start, end: o.end, free: o.freeDoors > 0 })), timezone: s.timezone };
    });
  });
  app.post("/public/dock/:token/book", async (req, reply) => {
    const l = await viaLink(P.parse(req.params).token);
    const b = PublicBook.parse(req.body);
    const carrier = l.carrier || b.carrier;
    if (!carrier) throw new HttpError(422, "carrier_required", "Tell us the carrier or company name.");
    if (!b.contactEmail && !b.contactPhone) throw new HttpError(422, "contact_required", "Give an email or phone number so the warehouse can reach you.");
    const direction = l.direction === "both" ? b.direction : l.direction;
    if (!direction) throw new HttpError(422, "direction_required", "Say whether you are delivering or collecting.");
    const out = await runAsTenant(l.tenant_id, async () => {
      const s = await loadSettings(db, l.tenant_id, l.site_id);
      const r = await withTx(db, async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`dock:${l.id}`]); // two requests on one link queue up, so the limit below holds
        const open = (await tx.query("SELECT count(*)::int AS n FROM dock_appointments WHERE link_id = $1 AND status = 'scheduled' AND start_at > now()", [l.id])).rows[0].n as number;
        if (open >= l.max_open) throw new HttpError(429, "too_many_bookings", "This link already has the maximum number of open bookings. Cancel one or ask the warehouse.");
        await checkRules(tx, l.tenant_id, l.site_id, s, b.start, b.slots, direction as Direction);
        const booked = await bookWindow(tx, { tenantId: l.tenant_id, siteId: l.site_id, start: b.start, minutes: s.slotMinutes * b.slots, direction: direction as "inbound" | "outbound", carrier, ref: b.ref ?? null, contactName: b.contactName, contactEmail: b.contactEmail, contactPhone: b.contactPhone, plate: b.plate, driver: b.driver, pallets: b.pallets, notes: b.notes, linkId: l.id, bookedBy: "carrier" });
        await tx.query("UPDATE dock_links SET last_used_at = now() WHERE id = $1", [l.id]);
        await audit(tx, { tenantId: l.tenant_id, userId: null, action: "dock.booked", entity: booked.number, details: { via: l.label, carrier } });
        return booked;
      });
      const n = await siteName(db, l.tenant_id, l.site_id);
      return { r, s, n, carrier };
    });
    const w = when(out.r.start, out.r.end, out.s.timezone);
    // The page says whether the confirmation really went out, so a carrier without mail knows to keep the code.
    let emailSent: boolean | null = null;
    if (b.contactEmail) emailSent = (await sendMail({ to: b.contactEmail, ...dockBookingMail({ kind: "booked", number: out.r.number, name: b.contactName, company: out.n.company, carrier: out.carrier, ...w, zone: out.s.timezone, code: out.r.cancelCode ?? "", locale: localeOf(req) }) }, req.log)).sent;
    if (out.s.notifyEmail) void sendMail({ to: out.s.notifyEmail, ...dockStaffMail({ kind: "booked", number: out.r.number, carrier: out.carrier, when: `${w.date} ${w.from}-${w.to}`, locale: localeOf(req) }) }, req.log);
    await runAsTenant(l.tenant_id, () => emit(db, l.tenant_id, "dock.booked", { number: out.r.number, carrier: out.carrier, direction, start: out.r.start.toISOString() })).catch(() => 0);
    // The door is not part of the answer: the gate tells the driver where to go.
    return reply.code(201).send({ number: out.r.number, cancelCode: out.r.cancelCode, start: out.r.start, end: out.r.end, timezone: out.s.timezone, emailSent });
  });
  /** Cancel with the number and the code from the confirmation. Frees the slot at once. */
  app.post("/public/dock/:token/cancel", async (req) => {
    const l = await viaLink(P.parse(req.params).token);
    const b = z.object({ number: z.string().trim().min(1).max(40), cancelCode: z.string().trim().min(4).max(20) }).parse(req.body);
    return runAsTenant(l.tenant_id, async () => {
      const mail = await withTx(db, async (tx) => {
        const a = (await tx.query("SELECT id, number, status, cancel_hash, carrier, contact_name, contact_email, start_at, end_at FROM dock_appointments WHERE tenant_id = $1 AND link_id = $2 AND number = $3 FOR UPDATE", [l.tenant_id, l.id, b.number])).rows[0];
        if (!a || !a.cancel_hash || !same(sha(b.cancelCode.toUpperCase()), a.cancel_hash)) throw new HttpError(404, "no_such_booking", "No booking matches that number and code.");
        if (a.status !== "scheduled") throw conflict("wrong_status", `This booking is ${a.status.replace("_", " ")} and cannot be cancelled here. Call the warehouse.`);
        await tx.query("UPDATE dock_appointments SET status = 'cancelled' WHERE id = $1", [a.id]);
        await audit(tx, { tenantId: l.tenant_id, userId: null, action: "dock.cancelled", entity: a.number, details: { via: l.label } });
        return a;
      });
      const s0 = await loadSettings(db, l.tenant_id, l.site_id);
      if (s0.notifyEmail) void sendMail({ to: s0.notifyEmail, ...dockStaffMail({ kind: "cancelled", number: mail.number, carrier: mail.carrier, locale: localeOf(req) }) }, req.log);
      if (mail.contact_email) {
        const s = s0, n = await siteName(db, l.tenant_id, l.site_id);
        void sendMail({ to: mail.contact_email, ...dockBookingMail({ kind: "cancelled", number: mail.number, name: mail.contact_name, company: n.company, carrier: mail.carrier, ...when(mail.start_at, mail.end_at, s.timezone), zone: s.timezone, locale: localeOf(req) }) }, req.log);
      }
      return { status: "cancelled" };
    });
  });
}
