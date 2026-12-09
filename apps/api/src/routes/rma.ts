import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bodyKey, once } from "../services/once.js";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Create = z.object({
  number: z.string().trim().min(1).max(40), orderNumber: z.string().trim().max(40).default(""), customer: z.string().trim().max(120).default(""), reason: z.string().trim().max(120).default(""),
  lines: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000), unitPrice: z.number().min(0).max(1e7).default(0) })).min(1).max(200),
});
const Receive = z.object({
  lines: z.array(z.object({ productId: Id, receivedQty: z.number().int().min(0).max(1_000_000), disposition: z.enum(["restock", "quarantine", "scrap"]), locationId: Id.optional() })).min(1).max(200),
});

export function rmaRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/rma", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT r.id, r.number, r.order_number AS "orderNumber", r.customer, r.reason, r.status, r.created_at AS "createdAt", r.closed_at AS "closedAt",
              (SELECT json_agg(json_build_object('productId', l.product_id, 'sku', p.sku, 'name', p.name, 'quantity', l.quantity, 'unitPrice', l.unit_price, 'receivedQty', l.received_qty, 'disposition', l.disposition) ORDER BY p.sku)
                 FROM rma_lines l JOIN products p ON p.id = l.product_id WHERE l.rma_id = r.id) AS lines
         FROM rma_orders r WHERE r.tenant_id = $1 AND r.site_id = $2 ORDER BY r.created_at DESC LIMIT 200`, [u.tenantId, siteId]);
    return { returns: rows };
  });

  app.post("/sites/:siteId/rma", async (req, reply) => {
    const u = requirePermission(req, "returns.process");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Create.parse(req.body);
    const id = await withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      let r;
      try { r = await tx.query("INSERT INTO rma_orders(tenant_id, site_id, number, order_number, customer, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, siteId, b.number, b.orderNumber, b.customer, b.reason, u.id]); }
      catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "A return with that number already exists."); throw e; }
      for (const l of b.lines) {
        if (!(await tx.query("SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2", [l.productId, u.tenantId])).rowCount) throw notFound("Product");
        await tx.query("INSERT INTO rma_lines(tenant_id, rma_id, product_id, quantity, unit_price) VALUES ($1,$2,$3,$4,$5)", [u.tenantId, r.rows[0].id, l.productId, l.quantity, l.unitPrice]);
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "rma.requested", entity: b.number });
      return r.rows[0].id as string;
    }));
    return reply.code(201).send({ id });
  });

  app.post("/sites/:siteId/rma/:id/review", async (req) => {
    const u = requirePermission(req, "returns.process");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { decision } = z.object({ decision: z.enum(["authorized", "rejected"]) }).parse(req.body);
    return withTx(db, async (tx) => {
      const r = (await tx.query("SELECT number, status FROM rma_orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!r) throw notFound("Return");
      if (r.status !== "requested") throw conflict("wrong_status", `This return is already ${r.status}.`);
      await tx.query("UPDATE rma_orders SET status = $2 WHERE id = $1", [id, decision]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `rma.${decision}`, entity: r.number });
      return { status: decision };
    });
  });

  /** Book in the parcel. Only restock lines go back into stock; every line records what was received and what was decided. */
  app.post("/sites/:siteId/rma/:id/receive", async (req) => {
    const u = requirePermission(req, "returns.process");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const b = Receive.parse(req.body);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const r = (await tx.query("SELECT number, status FROM rma_orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!r) throw notFound("Return");
      if (r.status !== "authorized") throw conflict("wrong_status", `This return is ${r.status}; only an authorized return can be received.`);
      const lines = (await tx.query("SELECT id, product_id, quantity FROM rma_lines WHERE rma_id = $1", [id])).rows;
      let restocked = 0;
      for (const l of lines) {
        const m = b.lines.find((x) => x.productId === l.product_id);
        if (!m) throw new HttpError(422, "incomplete_receipt", "Every line needs a received quantity and a disposition.");
        await tx.query("UPDATE rma_lines SET received_qty = $2, disposition = $3 WHERE id = $1", [l.id, m.receivedQty, m.disposition]);
        if (m.disposition === "restock" && m.receivedQty > 0) {
          if (!m.locationId) throw new HttpError(422, "location_required", "Choose where restocked units go.");
          await postMovement(tx, { tenantId: u.tenantId, siteId, productId: l.product_id, locationId: m.locationId, delta: m.receivedQty, reason: "Return (restock)", ref: r.number, actorUserId: u.id, idempotencyKey: `rma:${id}:${l.id}` });
          restocked += m.receivedQty;
        }
      }
      await tx.query("UPDATE rma_orders SET status = 'closed', closed_at = now() WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "rma.received", entity: r.number, details: { restocked } });
      return { status: "closed", restocked };
    }));
  });
}
