import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bodyKey, once } from "../services/once.js";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { canTransition, parseSerials } from "@/lib/domain/serials";
import type { SerialStatus } from "@/types";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });

export function serialKitRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/serials", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT s.serial, s.status, s.lot, p.id AS "productId", p.sku, l.code AS "locationCode", o.number AS "orderNumber",
              (SELECT json_agg(json_build_object('at', e.at, 'status', e.status, 'by', eu.name, 'ref', e.ref) ORDER BY e.id) FROM serial_events e LEFT JOIN users eu ON eu.id = e.user_id WHERE e.unit_id = s.id) AS history
         FROM serial_units s JOIN products p ON p.id = s.product_id LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN orders o ON o.id = s.order_id
        WHERE s.tenant_id = $1 AND s.site_id = $2 ORDER BY s.created_at DESC, s.serial LIMIT 2000`, [u.tenantId, siteId]);
    return { serials: rows };
  });

  /** Register serials against stock that is on hand. In-stock serials can never outnumber the units on hand. */
  app.post("/sites/:siteId/serials", async (req, reply) => {
    const u = requirePermission(req, "lpn.manage");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ productId: Id, locationId: Id, lot: z.string().trim().max(60).default(""), text: z.string().max(60_000) }).parse(req.body);
    const parsed = parseSerials(b.text);
    if (parsed.errors.length) throw new HttpError(422, "invalid_serials", parsed.errors.slice(0, 5).join(" "));
    if (!parsed.serials.length) throw new HttpError(422, "invalid_serials", "Enter at least one serial number.");
    await withTx(db, async (tx) => {
      // Lock the product's stock rows so two registrations cannot both claim the last free unit.
      const stock = (await tx.query("SELECT location_id, total FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 FOR UPDATE", [u.tenantId, siteId, b.productId])).rows;
      if (!stock.some((r) => r.location_id === b.locationId && r.total > 0)) throw new HttpError(422, "no_stock", "That product has no stock at the chosen location.");
      const onHand = stock.reduce((t, r) => t + r.total, 0);
      const used = (await tx.query("SELECT count(*)::int AS n FROM serial_units WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 AND status = 'in_stock'", [u.tenantId, siteId, b.productId])).rows[0].n;
      const room = Math.max(0, onHand - used);
      if (parsed.serials.length > room) throw new HttpError(422, "over_capacity", room === 1 ? `Only 1 more serial can be registered: ${onHand} units on hand.` : `Only ${room} more serials can be registered: ${onHand} units on hand.`);
      const dup = (await tx.query("SELECT serial FROM serial_units WHERE tenant_id = $1 AND serial = ANY($2::text[])", [u.tenantId, parsed.serials])).rows.map((r) => r.serial as string);
      if (dup.length) throw conflict("duplicate_serial", `${dup.slice(0, 3).join(", ")}${dup.length > 3 ? "…" : ""}: already registered.`);
      for (const s of parsed.serials) {
        const id = (await tx.query("INSERT INTO serial_units(tenant_id, site_id, serial, product_id, lot, location_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [u.tenantId, siteId, s, b.productId, b.lot, b.locationId])).rows[0].id;
        await tx.query("INSERT INTO serial_events(tenant_id, unit_id, status, user_id) VALUES ($1,$2,'in_stock',$3)", [u.tenantId, id, u.id]);
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "serials.registered", entity: b.productId, details: { count: parsed.serials.length } });
    });
    return reply.code(201).send({ registered: parsed.serials.length });
  });

  app.post("/sites/:siteId/serials/:serial/status", async (req) => {
    const u = requirePermission(req, "lpn.manage");
    const { siteId, serial } = Site.extend({ serial: z.string().min(3).max(40) }).parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ status: z.enum(["in_stock", "shipped", "returned", "scrapped"]), ref: z.string().trim().max(60).optional() }).parse(req.body);
    return withTx(db, async (tx) => {
      const unit = (await tx.query("SELECT id, status, product_id FROM serial_units WHERE tenant_id = $1 AND site_id = $2 AND serial = $3 FOR UPDATE", [u.tenantId, siteId, serial.toUpperCase()])).rows[0];
      if (!unit) throw notFound("Serial number");
      if (!canTransition(unit.status as SerialStatus, b.status)) throw conflict("wrong_status", `A ${unit.status.replace("_", " ")} unit cannot become ${b.status.replace("_", " ")}.`);
      let orderId: string | null = null;
      if (b.status === "shipped") {
        if (!b.ref) throw new HttpError(422, "order_required", "Enter the order this unit ships on.");
        const o = (await tx.query("SELECT id, status FROM orders WHERE tenant_id = $1 AND site_id = $2 AND number = $3", [u.tenantId, siteId, b.ref])).rows[0];
        if (!o) throw notFound("Order");
        if (!["picked", "shipped"].includes(o.status)) throw conflict("order_not_ready", `${b.ref} is not ready to ship.`);
        if (!(await tx.query("SELECT 1 FROM order_lines WHERE order_id = $1 AND product_id = $2", [o.id, unit.product_id])).rowCount) throw new HttpError(422, "not_on_order", `${b.ref} has no line for this product.`);
        orderId = o.id;
      }
      await tx.query("UPDATE serial_units SET status = $2, order_id = $3 WHERE id = $1", [unit.id, b.status, orderId]);
      await tx.query("INSERT INTO serial_events(tenant_id, unit_id, status, user_id, ref) VALUES ($1,$2,$3,$4,$5)", [u.tenantId, unit.id, b.status, u.id, b.ref ?? null]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `serial.${b.status}`, entity: serial });
      return { status: b.status };
    });
  });

  app.get("/kits", async (req) => {
    const u = requireAuth(req);
    const { rows } = await db.query(
      `SELECT k.id, k.sku, k.name, (SELECT json_agg(json_build_object('productId', c.product_id, 'sku', p.sku, 'quantity', c.quantity) ORDER BY p.sku) FROM kit_components c JOIN products p ON p.id = c.product_id WHERE c.kit_id = k.id) AS components
         FROM kits k WHERE k.tenant_id = $1 ORDER BY k.sku`, [u.tenantId]);
    return { kits: rows };
  });

  app.get("/sites/:siteId/kit-builds", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT b.id, b.number, b.kit_id AS "kitId", b.quantity, b.created_at AS "createdAt", us.name AS "by" FROM kit_builds b LEFT JOIN users us ON us.id = b.user_id
        WHERE b.tenant_id = $1 AND b.site_id = $2 ORDER BY b.created_at DESC LIMIT 200`, [u.tenantId, siteId]);
    return { builds: rows };
  });

  /** Consume the components (earliest expiry first, never held or reserved units) through the ledger. All or nothing. */
  app.post("/sites/:siteId/kits/:id/build", async (req, reply) => {
    const u = requirePermission(req, "kit.build");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ number: z.string().trim().min(1).max(40), quantity: z.number().int().min(1).max(100_000) }).parse(req.body);
    await withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const kit = (await tx.query("SELECT sku FROM kits WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
      if (!kit) throw notFound("Kit");
      const comps = (await tx.query("SELECT product_id, quantity FROM kit_components WHERE kit_id = $1 ORDER BY product_id", [id])).rows;
      for (const c of comps) {
        let left = c.quantity * b.quantity;
        const rows = (await tx.query(
          `SELECT id, location_id, lot, total - reserved AS free FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 AND hold IS NULL AND total - reserved > 0 ORDER BY expires_at NULLS LAST, id FOR UPDATE`,
          [u.tenantId, siteId, c.product_id])).rows;
        for (const r of rows) {
          if (left === 0) break;
          const take = Math.min(left, r.free);
          await postMovement(tx, { tenantId: u.tenantId, siteId, productId: c.product_id, locationId: r.location_id, lot: r.lot, delta: -take, reason: "Kit build", ref: kit.sku, actorUserId: u.id });
          left -= take;
        }
        if (left > 0) throw new HttpError(409, "insufficient_components", "Not enough available components.");
      }
      try { await tx.query("INSERT INTO kit_builds(tenant_id, site_id, number, kit_id, quantity, user_id) VALUES ($1,$2,$3,$4,$5,$6)", [u.tenantId, siteId, b.number, id, b.quantity, u.id]); }
      catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "A build with that number already exists."); throw e; }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "kit.built", entity: kit.sku, details: { quantity: b.quantity } });
    }));
    return reply.code(201).send({ ok: true });
  });
}
