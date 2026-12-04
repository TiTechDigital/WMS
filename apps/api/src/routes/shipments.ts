import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Create = z.object({
  number: z.string().trim().min(1).max(40), orderId: Id,
  carrier: z.string().trim().min(1).max(60), service: z.string().trim().min(1).max(60),
  cost: z.number().min(0).max(1e6), transitDays: z.number().int().min(0).max(60),
  cartons: z.array(z.object({
    cartonCode: z.string().trim().min(1).max(40), weightKg: z.number().min(0).max(1000), tracking: z.string().trim().min(6).max(60),
    items: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(200),
  })).min(1).max(100),
});

export function shipmentRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/shipments", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT s.id, s.number, o.number AS "orderNumber", s.carrier, s.service, s.cost, s.transit_days AS "transitDays", s.status, s.created_at AS "createdAt", cu.name AS "createdBy",
              (SELECT json_agg(json_build_object('seq', c.seq, 'cartonCode', c.carton_code, 'weightKg', c.weight_kg, 'tracking', c.tracking, 'items', c.items) ORDER BY c.seq)
                 FROM shipment_cartons c WHERE c.shipment_id = s.id) AS cartons
         FROM shipments s JOIN orders o ON o.id = s.order_id LEFT JOIN users cu ON cu.id = s.created_by
        WHERE s.tenant_id = $1 AND s.site_id = $2 ORDER BY s.created_at DESC LIMIT 200`, [u.tenantId, siteId]);
    return { shipments: rows };
  });

  app.post("/sites/:siteId/shipments", async (req, reply) => {
    const u = requirePermission(req, "ship.label");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Create.parse(req.body);
    const id = await withTx(db, async (tx) => {
      const o = (await tx.query("SELECT id, number, status FROM orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [b.orderId, u.tenantId, siteId])).rows[0];
      if (!o) throw notFound("Order");
      if (!["allocated", "picked"].includes(o.status)) throw conflict("wrong_status", `The order is ${o.status}; labels need it allocated or picked.`);
      // What goes in boxes must match what was ordered: no product that is not on the order, no more than ordered.
      const ordered = new Map<string, number>((await tx.query("SELECT product_id, sum(quantity)::int AS q FROM order_lines WHERE order_id = $1 GROUP BY product_id", [b.orderId])).rows.map((r) => [r.product_id, r.q]));
      const packed = new Map<string, number>();
      for (const c of b.cartons) for (const i of c.items) packed.set(i.productId, (packed.get(i.productId) ?? 0) + i.quantity);
      for (const [p, q] of packed) {
        if (!ordered.has(p)) throw new HttpError(422, "item_not_on_order", "A carton holds a product that is not on the order.");
        if (q > ordered.get(p)!) throw new HttpError(422, "over_packed", `More units are packed (${q}) than were ordered (${ordered.get(p)}).`);
      }
      let s;
      try {
        s = await tx.query("INSERT INTO shipments(tenant_id, site_id, number, order_id, carrier, service, cost, transit_days, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [u.tenantId, siteId, b.number, b.orderId, b.carrier, b.service, b.cost, b.transitDays, u.id]);
      } catch (e) {
        const c = e as { code?: string; constraint?: string };
        if (c.code === "23505" && c.constraint === "shipments_one_live_per_order") throw conflict("already_labelled", "This order already has labels; void them first.");
        if (c.code === "23505") throw conflict("duplicate_number", "A shipment with that number already exists.");
        throw e;
      }
      let seq = 1;
      for (const c of b.cartons) {
        try {
          await tx.query("INSERT INTO shipment_cartons(tenant_id, shipment_id, seq, carton_code, weight_kg, tracking, items) VALUES ($1,$2,$3,$4,$5,$6,$7)", [u.tenantId, s.rows[0].id, seq++, c.cartonCode, c.weightKg, c.tracking, JSON.stringify(c.items)]);
        } catch (e) {
          if ((e as { code?: string }).code === "23505") throw conflict("duplicate_tracking", "A tracking number is already in use.");
          throw e;
        }
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "shipment.labelled", entity: b.number, details: { order: o.number, cartons: b.cartons.length } });
      return s.rows[0].id as string;
    });
    return reply.code(201).send({ id });
  });

  app.post("/sites/:siteId/shipments/:id/void", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const s = (await tx.query("SELECT s.number, s.status, s.order_id, o.status AS order_status FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.id = $1 AND s.tenant_id = $2 AND s.site_id = $3 FOR UPDATE OF s", [id, u.tenantId, siteId])).rows[0];
      if (!s) throw notFound("Shipment");
      if (s.status !== "labelled") throw conflict("wrong_status", "These labels are already voided.");
      if (s.order_status === "shipped") throw conflict("already_shipped", "The order has shipped; labels cannot be voided.");
      await tx.query("UPDATE shipments SET status = 'voided' WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "shipment.voided", entity: s.number });
      return { status: "voided" };
    });
  });
}
