import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Transfer = z.object({
  inventoryId: Id, toLocationId: Id, quantity: z.number().int().min(1).max(1_000_000),
  idempotencyKey: z.string().min(8).max(80).optional(),
});
const Hold = z.object({ hold: z.enum(["quarantine", "qc_hold", "damaged", "expired"]).nullable(), reason: z.string().trim().min(1).max(200) });

export function moveRoutes(app: FastifyInstance, db: Db) {
  /** Move units between locations: one transaction, one removal and one receipt in the ledger. */
  app.post("/sites/:siteId/transfers", async (req) => {
    const u = requirePermission(req, "transfer.create");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Transfer.parse(req.body);
    return withTx(db, async (tx) => {
      const src = (await tx.query("SELECT product_id, location_id, lot, expires_at, hold FROM inventory WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [b.inventoryId, u.tenantId, siteId])).rows[0];
      if (!src) throw notFound("Stock record");
      if (src.location_id === b.toLocationId) throw new HttpError(422, "same_location", "The destination is the source location.");
      if (src.hold) throw new HttpError(409, "stock_on_hold", "Stock on hold cannot be moved.");
      const k = (s: string) => (b.idempotencyKey ? `${b.idempotencyKey}:${s}` : undefined);
      const base = { tenantId: u.tenantId, siteId, productId: src.product_id, lot: src.lot, ref: "Transfer", actorUserId: u.id };
      const out = await postMovement(tx, { ...base, locationId: src.location_id, delta: -b.quantity, reason: "Transfer out", idempotencyKey: k("out") });
      const inn = await postMovement(tx, { ...base, locationId: b.toLocationId, expiresAt: src.expires_at, delta: b.quantity, reason: "Transfer in", idempotencyKey: k("in") });
      if (!out.replayed) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "stock.transferred", entity: b.inventoryId, details: { quantity: b.quantity, to: b.toLocationId } });
      return { replayed: out.replayed && inn.replayed };
    });
  });

  app.post("/sites/:siteId/inventory/:id/hold", async (req) => {
    const u = requirePermission(req, "stock.hold");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const b = Hold.parse(req.body);
    return withTx(db, async (tx) => {
      const r = await tx.query("UPDATE inventory SET hold = $4, updated_at = now() WHERE id = $1 AND tenant_id = $2 AND site_id = $3 RETURNING hold", [id, u.tenantId, siteId, b.hold]);
      if (!r.rowCount) throw notFound("Stock record");
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: b.hold ? "stock.held" : "stock.released", entity: id, details: { hold: b.hold, reason: b.reason } });
      return { hold: r.rows[0].hold };
    });
  });
}
