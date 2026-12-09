import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bodyKey, once } from "../services/once.js";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { can } from "@/lib/domain/permissions";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, forbidden, HttpError, notFound } from "../errors.js";
import { enforceWorkflows } from "../services/workflow.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Req = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("adjustment"), inventoryId: Id, delta: z.number().int().refine((n) => n !== 0).refine((n) => Math.abs(n) <= 1_000_000), reason: z.string().trim().min(3).max(200) }),
  z.object({ kind: z.literal("count"), inventoryId: Id, countedQty: z.number().int().min(0).max(1_000_000), reason: z.string().trim().min(3).max(200).default("Cycle count") }),
]);

export function adjustmentRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/adjustments", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT a.id, a.kind, a.delta, a.counted_qty AS "countedQty", a.system_qty AS "systemQty", a.reason, a.status, p.sku, p.name, p.id AS "productId", p.unit_cost AS "unitCost",
              l.code AS "locationCode", ru.name AS "requestedBy", du.name AS "decidedBy", a.created_at AS "createdAt"
         FROM adjustments a JOIN inventory i ON i.id = a.inventory_id JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id
         JOIN users ru ON ru.id = a.requested_by LEFT JOIN users du ON du.id = a.decided_by
        WHERE a.tenant_id = $1 AND a.site_id = $2 ORDER BY a.created_at DESC LIMIT 200`, [u.tenantId, siteId]);
    if (!can(u.role, "money.view")) for (const r of rows) r.unitCost = 0;
    return { adjustments: rows };
  });

  app.post("/sites/:siteId/adjustments", async (req, reply) => {
    const u = requirePermission(req, "inventory.adjust");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Req.parse(req.body);
    const id = await withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const inv = (await tx.query("SELECT i.total, p.unit_cost FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.id = $1 AND i.tenant_id = $2 AND i.site_id = $3", [b.inventoryId, u.tenantId, siteId])).rows[0];
      if (!inv) throw notFound("Stock record");
      const units = Math.abs(b.kind === "adjustment" ? b.delta : b.countedQty - inv.total);
      await enforceWorkflows(tx, u, "adjustment.request", { units, value: Math.round(units * Number(inv.unit_cost) * 100) / 100, kind: b.kind, reason: b.reason }, b.inventoryId);
      const r = await tx.query(
        "INSERT INTO adjustments(tenant_id, site_id, kind, inventory_id, delta, counted_qty, system_qty, reason, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
        [u.tenantId, siteId, b.kind, b.inventoryId, b.kind === "adjustment" ? b.delta : null, b.kind === "count" ? b.countedQty : null, inv.total, b.reason, u.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `${b.kind}.requested`, entity: r.rows[0].id });
      return r.rows[0].id as string;
    }));
    return reply.code(201).send({ id });
  });

  const decide = (approve: boolean) => async (req: import("fastify").FastifyRequest) => {
    const u = requirePermission(req, "adjustment.approve");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const a = (await tx.query("SELECT * FROM adjustments WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!a) throw notFound("Adjustment");
      if (a.status !== "pending") throw conflict("already_decided", `This request is already ${a.status}.`);
      if (a.requested_by === u.id) throw forbidden("You cannot approve your own request.");
      if (approve) {
        const cost = Number((await tx.query("SELECT p.unit_cost FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.id = $1", [a.inventory_id])).rows[0].unit_cost);
        const now = (await tx.query("SELECT total FROM inventory WHERE id = $1", [a.inventory_id])).rows[0].total as number;
        const units = Math.abs(a.kind === "count" ? a.counted_qty - now : a.delta);
        await enforceWorkflows(tx, u, "adjustment.approve", { units, value: Math.round(units * cost * 100) / 100, kind: a.kind, reason: a.reason }, id);
        const inv = (await tx.query("SELECT product_id, location_id, lot, total FROM inventory WHERE id = $1 FOR UPDATE", [a.inventory_id])).rows[0];
        // A count corrects to what was found, measured against the stock as it is now.
        const delta = a.kind === "count" ? a.counted_qty - inv.total : a.delta;
        if (delta !== 0) await postMovement(tx, { tenantId: u.tenantId, siteId, productId: inv.product_id, locationId: inv.location_id, lot: inv.lot, delta, reason: a.kind === "count" ? "Cycle count" : "Adjustment", ref: a.reason.slice(0, 60), actorUserId: u.id });
      }
      const status = approve ? "approved" : "rejected";
      await tx.query("UPDATE adjustments SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1", [id, status, u.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `${a.kind}.${status}`, entity: id });
      return { status };
    });
  };
  app.post("/sites/:siteId/adjustments/:id/approve", decide(true));
  app.post("/sites/:siteId/adjustments/:id/reject", decide(false));
}
