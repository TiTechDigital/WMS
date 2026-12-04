import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requirePermission, requireSite } from "../plugins/auth.js";

const Id = z.string().uuid();
const Body = z.object({
  productId: Id, locationId: Id, quantity: z.number().int().min(1).max(1_000_000),
  lot: z.string().trim().max(60).default(""), orderNumber: z.string().trim().max(40).optional(),
  disposition: z.enum(["restock", "damaged", "quarantine"]),
  idempotencyKey: z.string().min(8).max(80),
});

export function returnRoutes(app: FastifyInstance, db: Db) {
  /** Receive returned goods back into stock; damaged or doubtful units go straight on hold so they cannot be allocated. */
  app.post("/sites/:siteId/returns", async (req, reply) => {
    const u = requirePermission(req, "returns.process");
    const { siteId } = z.object({ siteId: Id }).parse(req.params);
    requireSite(u, siteId);
    const b = Body.parse(req.body);
    const out = await withTx(db, async (tx) => {
      const r = await postMovement(tx, { tenantId: u.tenantId, siteId, productId: b.productId, locationId: b.locationId, lot: b.lot, delta: b.quantity, reason: `Return (${b.disposition})`, ref: b.orderNumber, actorUserId: u.id, idempotencyKey: b.idempotencyKey });
      if (!r.replayed) {
        if (b.disposition !== "restock") await tx.query("UPDATE inventory SET hold = $2 WHERE id = $1", [r.entry.inventoryId, b.disposition === "damaged" ? "damaged" : "quarantine"]);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "return.received", entity: b.orderNumber ?? b.productId, details: { quantity: b.quantity, disposition: b.disposition } });
      }
      return r;
    });
    return reply.code(out.replayed ? 200 : 201).send({ replayed: out.replayed });
  });
}
