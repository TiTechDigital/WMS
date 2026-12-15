import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";
import { can } from "@/lib/domain/permissions";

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
  lengthCm: z.number().min(0).max(100000).default(0), widthCm: z.number().min(0).max(100000).default(0), heightCm: z.number().min(0).max(100000).default(0),
  storage: z.enum(["ambient", "chilled", "hazmat", "high-value"]).default("ambient"),
  owner: z.string().trim().max(200).default(""),
}).refine((p) => p.maxStock >= p.minStock, { message: "maxStock must be at least minStock", path: ["maxStock"] });

const Movement = z.object({
  productId: Id, locationId: Id,
  lot: z.string().trim().max(60).default(""),
  delta: z.number().int().refine((n) => n !== 0, "delta must not be 0").refine((n) => Math.abs(n) <= 1_000_000),
  reason: z.enum(["Opening balance", "Receipt", "Adjustment"]),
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
    const { rows } = await db.query("SELECT id, sku, name, barcode, uom, units_per_case AS \"unitsPerCase\", weight_kg AS \"weightKg\", length_cm::float8 AS \"lengthCm\", width_cm::float8 AS \"widthCm\", height_cm::float8 AS \"heightCm\", storage, unit_cost AS \"unitCost\", unit_price AS \"unitPrice\", min_stock AS \"minStock\", max_stock AS \"maxStock\", status, owner FROM products WHERE tenant_id = $1 ORDER BY sku", [u.tenantId]);
    // Costs and prices are only for Supervisor and above; they never leave the server for anyone else.
    if (!can(u.role, "money.view")) for (const r of rows) { r.unitCost = 0; r.unitPrice = 0; }
    return { products: rows };
  });

  app.post("/products", async (req, reply) => {
    const u = requirePermission(req, "catalog.edit");
    const p = NewProduct.parse(req.body);
    try {
      const { rows } = await db.query(
        "INSERT INTO products(tenant_id, sku, name, barcode, unit_cost, unit_price, min_stock, max_stock, weight_kg, owner, length_cm, width_cm, height_cm, storage) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, sku, name, owner",
        [u.tenantId, p.sku.toUpperCase(), p.name, p.barcode ?? null, p.unitCost, p.unitPrice, p.minStock, p.maxStock, p.weightKg, p.owner, p.lengthCm, p.widthCm, p.heightCm, p.storage]
      );
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "product.created", entity: rows[0].sku });
      return reply.code(201).send(rows[0]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new HttpError(409, "duplicate_sku", "A product with that SKU already exists.");
      throw e;
    }
  });

  /**
   * Without `limit` the whole list comes back (the screens load it once). With `limit` it is paged in a stable
   * order by record id: pass the last `nextCursor` back as `cursor`. `q` matches the start of a SKU or location code.
   */
  app.get("/sites/:siteId/inventory", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(1000).optional(), cursor: Id.optional(), q: z.string().trim().max(60).optional(), productId: Id.optional(), onHold: z.enum(["true", "false"]).optional() }).parse(req.query);
    const where = ["i.tenant_id = $1", "i.site_id = $2"];
    const args: unknown[] = [u.tenantId, siteId];
    const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace("?", `$${args.length}`)); };
    if (q.cursor) add("i.id > ?", q.cursor);
    if (q.productId) add("i.product_id = ?", q.productId);
    if (q.onHold) where.push(q.onHold === "true" ? "i.hold IS NOT NULL" : "i.hold IS NULL");
    if (q.q) { const like = q.q.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`) + "%"; args.push(like); where.push(`i.id IN (SELECT x.id FROM inventory x WHERE x.tenant_id = $1 AND x.site_id = $2 AND x.product_id IN (SELECT id FROM products WHERE tenant_id = $1 AND lower(sku) LIKE $${args.length}) UNION ALL SELECT y.id FROM inventory y WHERE y.tenant_id = $1 AND y.site_id = $2 AND y.location_id IN (SELECT id FROM locations WHERE tenant_id = $1 AND site_id = $2 AND lower(code) LIKE $${args.length}))`); }
    const paged = q.limit !== undefined;
    const sql = `SELECT i.id, i.product_id AS "productId", i.location_id AS "locationId", p.sku, p.name, l.code AS "locationCode", i.lot, i.expires_at AS "expiresAt", i.total, i.reserved, i.total - i.reserved AS available, i.hold
         FROM inventory i JOIN products p ON p.id = i.product_id JOIN locations l ON l.id = i.location_id
        WHERE ${where.join(" AND ")} ORDER BY ${paged ? "i.id" : "p.sku, l.code, i.lot"} ${paged ? `LIMIT ${q.limit! + 1}` : ""}`;
    const { rows } = await db.query(sql, args);
    if (!paged) return { inventory: rows };
    const more = rows.length > q.limit!;
    const page = more ? rows.slice(0, q.limit!) : rows;
    return { inventory: page, nextCursor: more ? page[page.length - 1].id : null };
  });

  app.post("/sites/:siteId/stock/movements", async (req, reply) => {
    const u = requirePermission(req, "stock.post");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const m = Movement.parse(req.body);
    const out = await withTx(db, async (tx) => {
      const location = (await tx.query("SELECT status FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [m.locationId, u.tenantId, siteId])).rows[0];
      if (!location) throw notFound("Location");
      if (location.status !== "active") throw new HttpError(409, "location_unavailable", "This location is unavailable.");
      const inventory = (await tx.query("SELECT hold FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND location_id = $3 AND product_id = $4 AND lot = $5 FOR UPDATE", [u.tenantId, siteId, m.locationId, m.productId, m.lot])).rows[0];
      if (inventory?.hold) throw new HttpError(409, "stock_on_hold", "That stock is on hold.");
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

  /** Newest first. `before` is the id of the last entry already seen; `productId` and `reason` narrow it down. */
  app.get("/sites/:siteId/ledger", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), inventoryId: Id.optional(), productId: Id.optional(), reason: z.string().trim().max(60).optional(), before: z.coerce.number().int().positive().optional() }).parse(req.query);
    const where = ["l.tenant_id = $1", "l.site_id = $2"];
    const args: unknown[] = [u.tenantId, siteId];
    const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace("?", `$${args.length}`)); };
    if (q.inventoryId) add("l.inventory_id = ?", q.inventoryId);
    if (q.productId) add("l.product_id = ?", q.productId);
    if (q.reason) add("l.reason = ?", q.reason);
    if (q.before) add("l.id < ?", q.before);
    const { rows } = await db.query(
      `SELECT l.id, l.inventory_id AS "inventoryId", p.sku, l.lot, l.delta, l.balance, l.reason, l.ref, l.created_at AS "createdAt"
         FROM ledger l JOIN products p ON p.id = l.product_id
        WHERE ${where.join(" AND ")} ORDER BY l.id DESC LIMIT ${q.limit + 1}`, args);
    const more = rows.length > q.limit;
    const page = more ? rows.slice(0, q.limit) : rows;
    return { entries: page, nextBefore: more ? page[page.length - 1].id : null };
  });
}
