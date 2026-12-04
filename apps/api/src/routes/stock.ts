import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });

const NewProduct = z.object({
  sku: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/),
  name: z.string().trim().min(1).max(200),
  barcode: z.string().regex(/^\d{8,14}$/).optional(),
  unitCost: z.number().min(0).max(1e7).default(0),
  unitPrice: z.number().min(0).max(1e7).default(0),
  minStock: z.number().int().min(0).default(0),
  maxStock: z.number().int().min(0).default(0),
  weightKg: z.number().min(0).max(100000).default(0),
}).refine((p) => p.maxStock >= p.minStock, { message: "maxStock must be at least minStock", path: ["maxStock"] });

const Movement = z.object({
  productId: Id, locationId: Id,
  lot: z.string().trim().max(60).default(""),
  delta: z.number().int().refine((n) => n !== 0, "delta must not be 0").refine((n) => Math.abs(n) <= 1_000_000),
  reason: z.string().trim().min(1).max(120),
  ref: z.string().trim().max(60).optional(),
  expiresAt: z.coerce.date().optional(),
  idempotencyKey: z.string().min(8).max(80).optional(),
});

export function stockRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites", async (req) => {
    const u = requireAuth(req);
    const { rows } = await db.query("SELECT id, code, name FROM sites WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY code", [u.tenantId, u.siteIds]);
    return { sites: rows };
  });

  app.get("/products", async (req) => {
    const u = requireAuth(req);
    const { rows } = await db.query("SELECT id, sku, name, barcode, uom, units_per_case AS \"unitsPerCase\", weight_kg AS \"weightKg\", unit_cost AS \"unitCost\", unit_price AS \"unitPrice\", min_stock AS \"minStock\", max_stock AS \"maxStock\", status FROM products WHERE tenant_id = $1 ORDER BY sku", [u.tenantId]);
    return { products: rows };
  });

  app.post("/products", async (req, reply) => {
    const u = requirePermission(req, "catalog.edit");
    const p = NewProduct.parse(req.body);
    try {
      const { rows } = await db.query(
        "INSERT INTO products(tenant_id, sku, name, barcode, unit_cost, unit_price, min_stock, max_stock, weight_kg) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, sku, name",
        [u.tenantId, p.sku.toUpperCase(), p.name, p.barcode ?? null, p.unitCost, p.unitPrice, p.minStock, p.maxStock, p.weightKg]
      );
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "product.created", entity: rows[0].sku });
      return reply.code(201).send(rows[0]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new HttpError(409, "duplicate_sku", "A product with that SKU already exists.");
      throw e;
    }
  });

  app.get("/sites/:siteId/inventory", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT i.id, i.product_id AS "productId", i.location_id AS "locationId", p.sku, p.name, l.code AS "locationCode", i.lot, i.expires_at AS "expiresAt", i.total, i.reserved, i.total - i.reserved AS available, i.hold
         FROM inventory i JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id
        WHERE i.tenant_id = $1 AND i.site_id = $2 ORDER BY p.sku, l.code, i.lot`,
      [u.tenantId, siteId]
    );
    return { inventory: rows };
  });

  app.post("/sites/:siteId/stock/movements", async (req, reply) => {
    const u = requirePermission(req, "inventory.adjust");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const m = Movement.parse(req.body);
    const out = await withTx(db, async (tx) => {
      const r = await postMovement(tx, { tenantId: u.tenantId, siteId, actorUserId: u.id, ...m });
      if (!r.replayed) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "stock.moved", entity: m.productId, details: { delta: m.delta, reason: m.reason, ref: m.ref } });
      return r;
    });
    return reply.code(out.replayed ? 200 : 201).send({ entry: out.entry, replayed: out.replayed });
  });

  app.get("/sites/:siteId/locations", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query("SELECT id, code, type, status, capacity FROM locations WHERE tenant_id = $1 AND site_id = $2 ORDER BY code", [u.tenantId, siteId]);
    return { locations: rows };
  });

  app.get("/sites/:siteId/ledger", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), inventoryId: Id.optional() }).parse(req.query);
    const { rows } = await db.query(
      `SELECT l.id, l.inventory_id AS "inventoryId", p.sku, l.lot, l.delta, l.balance, l.reason, l.ref, l.created_at AS "createdAt"
         FROM ledger l JOIN products p ON p.id = l.product_id
        WHERE l.tenant_id = $1 AND l.site_id = $2 AND ($3::uuid IS NULL OR l.inventory_id = $3) ORDER BY l.id DESC LIMIT $4`,
      [u.tenantId, siteId, q.inventoryId ?? null, q.limit]
    );
    return { entries: rows };
  });
}
