import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, forbidden, HttpError, notFound } from "../errors.js";
import type { Permission } from "@/lib/domain/permissions";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Sheet = Site.extend({ id: Id });
const Create = z.object({
  number: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(120), scope: z.string().trim().max(40).default("Custom"), scheduledFor: z.coerce.date().optional(),
  inventoryIds: z.array(Id).min(1).max(2000),
});

export function countRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/counts", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT c.id, c.number, c.name, c.scope, c.status, c.scheduled_for AS "scheduledFor", c.created_at AS "createdAt", c.completed_at AS "completedAt", cu.name AS "createdBy", bu.name AS "countedBy",
              (SELECT json_agg(json_build_object('inventoryId', l.inventory_id, 'productId', i.product_id, 'sku', p.sku, 'name', p.name, 'locationCode', lc.code, 'expected', l.expected, 'counted', l.counted, 'unitCost', p.unit_cost) ORDER BY lc.code, p.sku)
                 FROM count_lines l JOIN inventory i ON i.id = l.inventory_id JOIN products p ON p.id = i.product_id JOIN locations lc ON lc.id = i.location_id WHERE l.sheet_id = c.id) AS lines
         FROM count_sheets c LEFT JOIN users cu ON cu.id = c.created_by LEFT JOIN users bu ON bu.id = c.counted_by
        WHERE c.tenant_id = $1 AND c.site_id = $2 ORDER BY c.created_at DESC LIMIT 100`, [u.tenantId, siteId]);
    return { counts: rows };
  });

  app.post("/sites/:siteId/counts", async (req, reply) => {
    const u = requirePermission(req, "count.manage");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Create.parse(req.body);
    const id = await withTx(db, async (tx) => {
      let c;
      try { c = await tx.query("INSERT INTO count_sheets(tenant_id, site_id, number, name, scope, scheduled_for, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, siteId, b.number, b.name, b.scope, b.scheduledFor ?? null, u.id]); }
      catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "A count with that number already exists."); throw e; }
      const r = await tx.query("INSERT INTO count_lines(tenant_id, sheet_id, inventory_id, expected) SELECT $1, $2, id, total FROM inventory WHERE tenant_id = $1 AND site_id = $3 AND id = ANY($4::uuid[])", [u.tenantId, c.rows[0].id, siteId, [...new Set(b.inventoryIds)]]);
      if (!r.rowCount) throw notFound("Stock record");
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "count.scheduled", entity: b.number, details: { lines: r.rowCount } });
      return c.rows[0].id as string;
    });
    return reply.code(201).send({ id });
  });

  /** Load and lock a sheet, check the status, run the change. */
  const act = (perm: Permission, from: string[], run: (a: { tx: import("../db.js").Tx; u: ReturnType<typeof requirePermission>; sheet: Record<string, unknown>; siteId: string; req: FastifyRequest }) => Promise<Record<string, unknown>>) =>
    async (req: FastifyRequest) => {
      const u = requirePermission(req, perm);
      const { siteId, id } = Sheet.parse(req.params);
      requireSite(u, siteId);
      return withTx(db, async (tx) => {
        const sheet = (await tx.query("SELECT * FROM count_sheets WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
        if (!sheet) throw notFound("Count");
        if (!from.includes(sheet.status)) throw conflict("wrong_status", `The count is ${sheet.status}; this needs it to be ${from.join(" or ")}.`);
        return run({ tx, u, sheet, siteId, req });
      });
    };

  app.post("/sites/:siteId/counts/:id/start", act("inventory.adjust", ["scheduled"], async ({ tx, u, sheet }) => {
    await tx.query("UPDATE count_sheets SET status = 'in_progress', counted_by = COALESCE(counted_by, $2) WHERE id = $1", [sheet.id, u.id]);
    return { status: "in_progress" };
  }));

  app.post("/sites/:siteId/counts/:id/record", act("inventory.adjust", ["in_progress"], async ({ tx, sheet, req }) => {
    const b = z.object({ inventoryId: Id, counted: z.number().int().min(0).max(10_000_000).nullable() }).parse(req.body);
    const r = await tx.query("UPDATE count_lines SET counted = $3 WHERE sheet_id = $1 AND inventory_id = $2", [sheet.id, b.inventoryId, b.counted]);
    if (!r.rowCount) throw notFound("Count line");
    return { ok: true };
  }));

  app.post("/sites/:siteId/counts/:id/submit", act("inventory.adjust", ["in_progress"], async ({ tx, u, sheet }) => {
    const l = (await tx.query("SELECT count(*) FILTER (WHERE counted IS NULL)::int AS open, count(*) FILTER (WHERE counted IS NOT NULL AND counted <> expected)::int AS variances FROM count_lines WHERE sheet_id = $1", [sheet.id])).rows[0];
    if (l.open > 0) throw new HttpError(422, "count_incomplete", l.open === 1 ? "1 line has not been counted." : `${l.open} lines have not been counted.`);
    const status = l.variances > 0 ? "review" : "completed";
    await tx.query("UPDATE count_sheets SET status = $2, completed_at = CASE WHEN $2 = 'completed' THEN now() END WHERE id = $1", [sheet.id, status]);
    await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "count.submitted", entity: sheet.number as string, details: { variances: l.variances, status } });
    return { status, variances: l.variances };
  }));

  /** Approve: every variance is posted through the ledger, measured against the stock as it is now. Never by the counter. */
  app.post("/sites/:siteId/counts/:id/approve", act("count.approve", ["review"], async ({ tx, u, sheet, siteId }) => {
    if (sheet.counted_by === u.id) throw forbidden("You counted this sheet; another approver must sign it off.");
    const lines = (await tx.query("SELECT l.counted, i.id AS inv, i.product_id, i.location_id, i.lot, i.total FROM count_lines l JOIN inventory i ON i.id = l.inventory_id WHERE l.sheet_id = $1 ORDER BY i.id FOR UPDATE OF i", [sheet.id])).rows;
    let posted = 0;
    for (const l of lines) {
      const delta = l.counted - l.total;
      if (delta === 0) continue;
      await postMovement(tx, { tenantId: u.tenantId, siteId, productId: l.product_id, locationId: l.location_id, lot: l.lot, delta, reason: "Cycle count", ref: sheet.number as string, actorUserId: u.id });
      posted++;
    }
    await tx.query("UPDATE count_sheets SET status = 'completed', approved_by = $2, completed_at = now() WHERE id = $1", [sheet.id, u.id]);
    await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "count.approved", entity: sheet.number as string, details: { posted } });
    return { status: "completed", posted };
  }));

  app.post("/sites/:siteId/counts/:id/recount", act("count.approve", ["review"], async ({ tx, u, sheet }) => {
    await tx.query("UPDATE count_lines SET counted = NULL WHERE sheet_id = $1 AND counted IS DISTINCT FROM expected", [sheet.id]);
    await tx.query("UPDATE count_sheets SET status = 'in_progress' WHERE id = $1", [sheet.id]);
    await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "count.recount", entity: sheet.number as string });
    return { status: "in_progress" };
  }));

  app.post("/sites/:siteId/counts/:id/cancel", act("count.manage", ["scheduled", "in_progress", "review"], async ({ tx, u, sheet }) => {
    await tx.query("UPDATE count_sheets SET status = 'cancelled' WHERE id = $1", [sheet.id]);
    await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "count.cancelled", entity: sheet.number as string });
    return { status: "cancelled" };
  }));
}
