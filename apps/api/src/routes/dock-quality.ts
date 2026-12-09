import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { holdFor, judge, samplingPlan } from "@/lib/domain/quality";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });

const NewAppt = z.object({
  number: z.string().trim().min(1).max(40), doorId: Id, direction: z.enum(["inbound", "outbound"]), carrier: z.string().trim().min(1).max(80), ref: z.string().trim().max(60).optional(),
  start: z.coerce.date(), end: z.coerce.date(),
});
const NewInspection = z.object({ number: z.string().trim().min(1).max(40), inventoryId: Id, kind: z.enum(["qc", "damage"]), notes: z.string().trim().max(300).optional() });
const Record = z.object({ defects: z.number().int().min(0).max(1_000_000), critical: z.boolean(), notes: z.string().trim().max(300).optional() });

const STATUS_NEXT: Record<string, string[]> = { scheduled: ["checked_in", "completed", "cancelled", "no_show"], checked_in: ["completed", "cancelled"], completed: [], cancelled: [], no_show: [] };

export function dockQualityRoutes(app: FastifyInstance, db: Db) {
  /** Newest first. `when` = upcoming (not yet finished or in progress), today, past or all; `status` narrows further; `q` matches number, carrier or plate. */
  app.get("/sites/:siteId/dock-appointments", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ when: z.enum(["upcoming", "today", "past", "all"]).default("all"), status: z.enum(["scheduled", "checked_in", "completed", "cancelled", "no_show"]).optional(), q: z.string().trim().max(60).optional() }).parse(req.query);
    const where = ["a.tenant_id = $1", "a.site_id = $2"];
    const args: unknown[] = [u.tenantId, siteId];
    if (q.when === "upcoming") where.push("a.status IN ('scheduled','checked_in') AND (a.end_at >= now() OR a.status = 'checked_in')");
    if (q.when === "today") where.push("a.start_at::date = current_date");
    if (q.when === "past") where.push("a.end_at < now()");
    if (q.status) { args.push(q.status); where.push(`a.status = $${args.length}`); }
    if (q.q) { args.push("%" + q.q.toLowerCase().replace(/[%_]/g, (c) => "\\" + c) + "%"); where.push(`(lower(a.number) LIKE $${args.length} OR lower(a.carrier) LIKE $${args.length} OR lower(a.plate) LIKE $${args.length})`); }
    const { rows } = await db.query(
      `SELECT a.id, a.number, l.code AS door, a.direction, a.carrier, a.ref, a.start_at AS start, a.end_at AS "end", a.status, a.plate, a.driver, a.pallets, a.contact_name AS "contactName", a.booked_by AS "bookedBy", a.checked_in_at AS "checkedInAt", a.docked_at AS "dockedAt", a.completed_at AS "completedAt"
         FROM dock_appointments a JOIN locations l ON l.id = a.door_id WHERE ${where.join(" AND ")} ORDER BY a.start_at ${q.when === "upcoming" ? "ASC" : "DESC"} LIMIT 500`, args);
    return { appointments: rows };
  });

  app.post("/sites/:siteId/dock-appointments", async (req, reply) => {
    const u = requirePermission(req, "dock.manage");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = NewAppt.parse(req.body);
    if (!(b.end > b.start)) throw new HttpError(422, "invalid_slot", "End must be after start.");
    if (b.end.getTime() - b.start.getTime() > 4 * 3600_000) throw new HttpError(422, "invalid_slot", "Slots are limited to 4 hours.");
    const id = await withTx(db, async (tx) => {
      const door = (await tx.query("SELECT type FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [b.doorId, u.tenantId, siteId])).rows[0];
      if (!door) throw notFound("Dock door");
      if (door.type !== "dock") throw new HttpError(422, "not_a_dock", "That location is not a dock door.");
      try {
        const r = await tx.query("INSERT INTO dock_appointments(tenant_id, site_id, number, door_id, direction, carrier, ref, start_at, end_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
          [u.tenantId, siteId, b.number, b.doorId, b.direction, b.carrier, b.ref ?? null, b.start, b.end, u.id]);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "dock.booked", entity: b.number });
        return r.rows[0].id as string;
      } catch (e) {
        const c = e as { code?: string; constraint?: string };
        if (c.code === "23P01") throw conflict("door_booked", "That door is already booked in that window.");
        if (c.code === "23505") throw conflict("duplicate_number", "An appointment with that number already exists.");
        throw e;
      }
    });
    return reply.code(201).send({ id });
  });

  app.post("/sites/:siteId/dock-appointments/:id/status", async (req) => {
    const u = requirePermission(req, "dock.manage");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { status } = z.object({ status: z.enum(["checked_in", "completed", "cancelled", "no_show"]) }).parse(req.body);
    return withTx(db, async (tx) => {
      const a = (await tx.query("SELECT number, status FROM dock_appointments WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!a) throw notFound("Appointment");
      if (!STATUS_NEXT[a.status].includes(status)) throw conflict("wrong_status", `A ${a.status.replace("_", " ")} appointment cannot become ${status.replace("_", " ")}.`);
      await tx.query("UPDATE dock_appointments SET status = $2, checked_in_at = CASE WHEN $2 = 'checked_in' THEN coalesce(checked_in_at, now()) ELSE checked_in_at END, completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END, docked_at = CASE WHEN $2 = 'completed' THEN coalesce(docked_at, now()) ELSE docked_at END WHERE id = $1", [id, status]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `dock.${status}`, entity: a.number });
      return { status };
    });
  });

  app.get("/sites/:siteId/inspections", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT n.id, n.number, n.kind, n.inventory_id AS "inventoryId", p.sku, i.lot, l.code AS "locationCode", n.lot_size AS "lotSize", n.sample_size AS "sampleSize", n.accept_number AS "acceptNumber",
              n.defects, n.critical, n.notes, n.status, n.disposition, n.created_at AS "createdAt", iu.name AS inspector
         FROM inspections n JOIN inventory i ON i.id = n.inventory_id JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id LEFT JOIN users iu ON iu.id = n.inspector
        WHERE n.tenant_id = $1 AND n.site_id = $2 ORDER BY n.created_at DESC LIMIT 300`, [u.tenantId, siteId]);
    return { inspections: rows };
  });

  /** Opening an inspection puts the stock on hold at once (QC hold, or damaged for a damage report which is recorded as failed). */
  app.post("/sites/:siteId/inspections", async (req, reply) => {
    const u = requirePermission(req, "qc.inspect");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = NewInspection.parse(req.body);
    const id = await withTx(db, async (tx) => {
      const inv = (await tx.query("SELECT id, total FROM inventory WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [b.inventoryId, u.tenantId, siteId])).rows[0];
      if (!inv) throw notFound("Stock record");
      if (inv.total <= 0) throw new HttpError(422, "no_stock", "There is no stock to inspect.");
      const plan = samplingPlan(inv.total);
      const damage = b.kind === "damage";
      try {
        const r = await tx.query(
          `INSERT INTO inspections(tenant_id, site_id, number, kind, inventory_id, lot_size, sample_size, accept_number, notes, status, disposition, critical, inspector)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [u.tenantId, siteId, b.number, b.kind, b.inventoryId, inv.total, plan.sampleSize, plan.acceptNumber, b.notes ?? null, damage ? "failed" : "pending", damage ? "quarantine" : null, damage, damage ? u.id : null]);
        await tx.query("UPDATE inventory SET hold = $2, updated_at = now() WHERE id = $1", [b.inventoryId, damage ? "damaged" : "qc_hold"]);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: damage ? "damage.reported" : "qc.opened", entity: b.number });
        return r.rows[0].id as string;
      } catch (e) {
        const c = e as { code?: string; constraint?: string };
        if (c.code === "23505" && c.constraint === "inspections_one_pending") throw conflict("already_open", "This stock already has an open inspection.");
        if (c.code === "23505") throw conflict("duplicate_number", "An inspection with that number already exists.");
        throw e;
      }
    });
    return reply.code(201).send({ id });
  });

  /** The verdict comes from the sampling plan (accept/reject numbers), not from the client. */
  app.post("/sites/:siteId/inspections/:id/record", async (req) => {
    const u = requirePermission(req, "qc.inspect");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const b = Record.parse(req.body);
    return withTx(db, async (tx) => {
      const n = (await tx.query("SELECT number, status, sample_size, accept_number, inventory_id, notes FROM inspections WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!n) throw notFound("Inspection");
      if (n.status !== "pending") throw conflict("wrong_status", "This inspection is not open.");
      let verdict;
      try { verdict = judge(n.sample_size, n.accept_number, b.defects, b.critical); } catch (e) { throw new HttpError(422, "invalid_result", (e as Error).message); }
      const hold = holdFor(verdict.disposition, "qc");
      await tx.query("UPDATE inspections SET defects = $2, critical = $3, notes = COALESCE($4, notes), status = $5, disposition = $6, inspector = $7 WHERE id = $1", [id, b.defects, b.critical, b.notes ?? null, verdict.passed ? "passed" : "failed", verdict.disposition, u.id]);
      await tx.query("UPDATE inventory SET hold = $2, updated_at = now() WHERE id = $1", [n.inventory_id, hold === "available" ? null : hold]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: verdict.passed ? "qc.passed" : "qc.failed", entity: n.number, details: { defects: b.defects, critical: b.critical } });
      return { status: verdict.passed ? "passed" : "failed", disposition: verdict.disposition };
    });
  });
}
