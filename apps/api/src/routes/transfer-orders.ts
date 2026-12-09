import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { createTransfer } from "../services/transfers.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Create = z.object({
  number: z.string().trim().min(1).max(40), type: z.enum(["internal", "replenishment"]),
  fromLocationId: Id, toLocationId: Id, reason: z.string().trim().max(200).default(""),
  lines: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(200),
});
const NEXT: Record<string, string[]> = { requested: ["in_transit", "completed", "cancelled"], in_transit: ["completed", "cancelled"], completed: [], cancelled: [] };

/** Take `quantity` of a product out of a location (earliest expiry first, never held or reserved units) and put it in another. */
async function moveProduct(tx: Tx, a: { tenantId: string; siteId: string; productId: string; from: string; to: string; quantity: number; ref: string; userId: string }) {
  const rows = (await tx.query(
    `SELECT id, lot, expires_at, total - reserved AS free FROM inventory
      WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 AND location_id = $4 AND hold IS NULL AND total - reserved > 0
      ORDER BY expires_at NULLS LAST, id FOR UPDATE`, [a.tenantId, a.siteId, a.productId, a.from])).rows;
  let left = a.quantity;
  for (const r of rows) {
    if (left === 0) break;
    const take = Math.min(left, r.free);
    const base = { tenantId: a.tenantId, siteId: a.siteId, productId: a.productId, lot: r.lot, ref: a.ref, actorUserId: a.userId };
    await postMovement(tx, { ...base, locationId: a.from, delta: -take, reason: "Transfer out" });
    await postMovement(tx, { ...base, locationId: a.to, expiresAt: r.expires_at, delta: take, reason: "Transfer in" });
    left -= take;
  }
  if (left > 0) throw new HttpError(409, "insufficient_stock", `Only ${a.quantity - left} of ${a.quantity} available to move at the source location.`);
}

export function transferOrderRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/transfer-orders", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT t.id, t.number, t.type, t.status, t.reason, t.group_key AS "groupKey", fl.code AS "fromCode", tl.code AS "toCode", t.created_at AS "createdAt", t.completed_at AS "completedAt",
              ru.name AS "requestedBy", au.name AS "assignedTo",
              (SELECT json_agg(json_build_object('productId', x.product_id, 'sku', p.sku, 'name', p.name, 'quantity', x.quantity) ORDER BY p.sku)
                 FROM transfer_lines x JOIN products p ON p.id = x.product_id WHERE x.transfer_id = t.id) AS lines
         FROM transfer_orders t JOIN locations fl ON fl.id = t.from_location_id JOIN locations tl ON tl.id = t.to_location_id
         LEFT JOIN users ru ON ru.id = t.requested_by LEFT JOIN users au ON au.id = t.assigned_to
        WHERE t.tenant_id = $1 AND t.site_id = $2 ORDER BY t.created_at DESC LIMIT 200`, [u.tenantId, siteId]);
    return { transfers: rows };
  });

  app.post("/sites/:siteId/transfer-orders", async (req, reply) => {
    const u = requirePermission(req, "transfer.create");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Create.parse(req.body);
    const id = await withTx(db, (tx) => createTransfer(tx, u, siteId, b));
    return reply.code(201).send({ id });
  });

  app.post("/sites/:siteId/transfer-orders/:id/status", async (req) => {
    const u = requirePermission(req, "transfer.create");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { status } = z.object({ status: z.enum(["in_transit", "completed", "cancelled"]) }).parse(req.body);
    return withTx(db, async (tx) => {
      const t = (await tx.query("SELECT * FROM transfer_orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!t) throw notFound("Transfer");
      // The parts of one slotting swap belong together: they move, or are cancelled, as one, so stock never ends up half swapped.
      const members = t.group_key
        ? (await tx.query("SELECT * FROM transfer_orders WHERE tenant_id = $1 AND site_id = $2 AND group_key = $3 ORDER BY number FOR UPDATE", [u.tenantId, siteId, t.group_key])).rows
        : [t];
      for (const m of members) if (!NEXT[m.status].includes(status)) throw conflict("wrong_status", `A ${m.status} transfer cannot become ${status}.`);
      for (const m of members) {
        if (status === "completed") {
          const lines = (await tx.query("SELECT product_id, quantity FROM transfer_lines WHERE transfer_id = $1 ORDER BY product_id", [m.id])).rows;
          for (const l of lines) await moveProduct(tx, { tenantId: u.tenantId, siteId, productId: l.product_id, from: m.from_location_id, to: m.to_location_id, quantity: l.quantity, ref: m.number, userId: u.id });
        }
        await tx.query("UPDATE transfer_orders SET status = $2, completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END, assigned_to = COALESCE(assigned_to, CASE WHEN $2 = 'in_transit' THEN $3::uuid END) WHERE id = $1", [m.id, status, u.id]);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `transfer.${status}`, entity: m.number });
      }
      return { status, moves: members.length };
    });
  });
}
