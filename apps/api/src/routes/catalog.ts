import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";
import { validateRules } from "@/lib/domain/rules";
import type { WmsRules } from "@/types";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const ProductFields = z.object({
  name: z.string().trim().min(1).max(200), barcode: z.string().trim().max(60).nullable().optional(), uom: z.string().trim().min(1).max(10).default("EA"),
  unitsPerCase: z.number().int().min(1).max(100_000).default(1), weightKg: z.number().min(0).max(100_000).default(0),
  lengthCm: z.number().min(0).max(100_000).optional(), widthCm: z.number().min(0).max(100_000).optional(), heightCm: z.number().min(0).max(100_000).optional(),
  storage: z.enum(["ambient", "chilled", "hazmat", "high-value"]).optional(),
  unitCost: z.number().min(0).max(1e7).default(0), unitPrice: z.number().min(0).max(1e7).default(0),
  minStock: z.number().int().min(0).max(1e7).default(0), maxStock: z.number().int().min(0).max(1e7).default(0),
  status: z.enum(["active", "draft", "discontinued"]).default("active"),
  owner: z.string().trim().max(200).optional(),
});
const Rules = z.object({
  allocation: z.object({ strategy: z.enum(["FEFO", "FIFO"]), allowPartial: z.boolean(), minShelfLifeDays: z.number(), preferPickFace: z.boolean() }),
  replenishment: z.object({ triggerPct: z.number(), targetPct: z.number(), fromTypes: z.array(z.enum(["pallet", "bulk"])) }),
  wave: z.object({ groupBy: z.enum(["carrier", "zone", "priority"]), maxOrders: z.number(), cutoffBufferMin: z.number() }),
}).passthrough();
const Kind = z.enum(["supplier", "customer", "employee"]);

export function catalogRoutes(app: FastifyInstance, db: Db) {
  /* Products: edit one, or import many all-or-nothing */
  app.put("/products/:id", async (req) => {
    const u = requirePermission(req, "catalog.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const p = ProductFields.parse(req.body);
    if (p.maxStock < p.minStock) throw new HttpError(422, "invalid_product", "Maximum stock must not be below minimum stock.");
    const r = await db.query(
      `UPDATE products SET name=$3, barcode=$4, uom=$5, units_per_case=$6, weight_kg=$7, unit_cost=$8, unit_price=$9, min_stock=$10, max_stock=$11, status=$12, owner=COALESCE($13, owner), length_cm=coalesce($14,length_cm), width_cm=coalesce($15,width_cm), height_cm=coalesce($16,height_cm), storage=coalesce($17,storage), updated_at=now()
        WHERE id=$1 AND tenant_id=$2 RETURNING sku`, [id, u.tenantId, p.name, p.barcode ?? null, p.uom, p.unitsPerCase, p.weightKg, p.unitCost, p.unitPrice, p.minStock, p.maxStock, p.status, p.owner ?? null, p.lengthCm ?? null, p.widthCm ?? null, p.heightCm ?? null, p.storage ?? null]);
    if (!r.rowCount) throw notFound("Product");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "product.updated", entity: r.rows[0].sku });
    return { ok: true };
  });

  app.post("/products/import", async (req) => {
    const u = requirePermission(req, "catalog.edit");
    const { rows } = z.object({ rows: z.array(ProductFields.partial().extend({ sku: z.string().trim().min(1).max(60) })).min(1).max(2000) }).parse(req.body);
    const seen = new Set<string>();
    for (const r of rows) { const k = r.sku.toUpperCase(); if (seen.has(k)) throw new HttpError(422, "duplicate_sku", `${k} appears more than once.`); seen.add(k); }
    return withTx(db, async (tx) => {
      let created = 0, updated = 0;
      for (const r of rows) {
        const sku = r.sku.toUpperCase();
        const cur = (await tx.query("SELECT id, min_stock, max_stock FROM products WHERE tenant_id = $1 AND sku = $2 FOR UPDATE", [u.tenantId, sku])).rows[0];
        if (cur) {
          const min = r.minStock ?? cur.min_stock, max = r.maxStock ?? cur.max_stock;
          if (max < min) throw new HttpError(422, "invalid_product", `${sku}: maximum stock is below minimum stock.`);
          await tx.query(
            `UPDATE products SET name=coalesce($3,name), barcode=coalesce($4,barcode), uom=coalesce($5,uom), units_per_case=coalesce($6,units_per_case), weight_kg=coalesce($7,weight_kg),
               unit_cost=coalesce($8,unit_cost), unit_price=coalesce($9,unit_price), min_stock=$10, max_stock=$11, length_cm=coalesce($12,length_cm), width_cm=coalesce($13,width_cm), height_cm=coalesce($14,height_cm), storage=coalesce($15,storage), updated_at=now() WHERE id=$1 AND tenant_id=$2`,
            [cur.id, u.tenantId, r.name ?? null, r.barcode ?? null, r.uom ?? null, r.unitsPerCase ?? null, r.weightKg ?? null, r.unitCost ?? null, r.unitPrice ?? null, min, max, r.lengthCm ?? null, r.widthCm ?? null, r.heightCm ?? null, r.storage ?? null]);
          updated++;
        } else {
          const p = ProductFields.parse({ name: r.name ?? sku, ...r });
          if (p.maxStock < p.minStock) throw new HttpError(422, "invalid_product", `${sku}: maximum stock is below minimum stock.`);
          await tx.query("INSERT INTO products(tenant_id, sku, name, barcode, uom, units_per_case, weight_kg, unit_cost, unit_price, min_stock, max_stock, length_cm, width_cm, height_cm, storage) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)",
            [u.tenantId, sku, p.name, p.barcode ?? null, p.uom, p.unitsPerCase, p.weightKg, p.unitCost, p.unitPrice, p.minStock, p.maxStock, p.lengthCm ?? 0, p.widthCm ?? 0, p.heightCm ?? 0, p.storage ?? "ambient"]);
          created++;
        }
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "product.imported", entity: "catalog", details: { created, updated } });
      return { created, updated };
    });
  });

  /* Locations and recalls */
  app.post("/sites/:siteId/locations/:id/status", async (req) => {
    const u = requirePermission(req, "location.block");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { status } = z.object({ status: z.enum(["active", "blocked", "maintenance", "reserved"]) }).parse(req.body);
    const r = await db.query("UPDATE locations SET status = $4 WHERE id = $1 AND tenant_id = $2 AND site_id = $3 RETURNING code", [id, u.tenantId, siteId, status]);
    if (!r.rowCount) throw notFound("Location");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "location.status", entity: r.rows[0].code, details: { status } });
    return { status };
  });

  /** Put every on-hand record of a lot into quarantine at once. Stock already on a hold keeps it. */
  app.post("/sites/:siteId/recall", async (req) => {
    const u = requirePermission(req, "stock.hold");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ lot: z.string().trim().min(1).max(60), reason: z.string().trim().max(200).default("") }).parse(req.body);
    return withTx(db, async (tx) => {
      const r = await tx.query("UPDATE inventory SET hold = 'quarantine', updated_at = now() WHERE tenant_id = $1 AND site_id = $2 AND upper(lot) = upper($3) AND total > 0 AND hold IS NULL RETURNING id", [u.tenantId, siteId, b.lot]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "lot.recalled", entity: b.lot.toUpperCase(), details: { records: r.rowCount, reason: b.reason } });
      return { held: r.rowCount };
    });
  });

  app.post("/sites/:siteId/quarantine-expired", async (req) => {
    const u = requirePermission(req, "stock.hold");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const r = await tx.query("UPDATE inventory SET hold = 'expired', updated_at = now() WHERE tenant_id = $1 AND site_id = $2 AND total > 0 AND hold IS NULL AND expires_at IS NOT NULL AND expires_at < now() RETURNING id", [u.tenantId, siteId]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "stock.expired_held", entity: siteId, details: { records: r.rowCount } });
      return { held: r.rowCount };
    });
  });

  /* Warehouse rules */
  app.get("/rules", async (req) => {
    const u = requireAuth(req);
    const r = (await db.query("SELECT rules FROM tenant_settings WHERE tenant_id = $1", [u.tenantId])).rows[0];
    return { rules: r?.rules ?? null };
  });
  app.put("/rules", async (req) => {
    const u = requirePermission(req, "rules.edit");
    const rules = Rules.parse(req.body) as unknown as WmsRules;
    const errs = validateRules(rules);
    if (errs.length) throw new HttpError(422, "invalid_rules", errs.join(" "));
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO tenant_settings(tenant_id, rules, updated_by) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO UPDATE SET rules = $2, updated_by = $3, updated_at = now()", [u.tenantId, JSON.stringify(rules), u.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "rules.changed", entity: "rules" });
    });
    return { rules };
  });

  /* Suppliers, customers and employees */
  app.get("/master/:kind", async (req) => {
    const u = requireAuth(req);
    const { kind } = z.object({ kind: Kind }).parse(req.params);
    const { rows } = await db.query("SELECT key, data FROM master_records WHERE tenant_id = $1 AND kind = $2 ORDER BY name", [u.tenantId, kind]);
    return { records: rows.map((r) => ({ ...r.data, id: r.key })) };
  });
  app.put("/master/:kind/:key", async (req) => {
    const u = requirePermission(req, "catalog.edit");
    const { kind, key } = z.object({ kind: Kind, key: z.string().min(1).max(80) }).parse(req.params);
    const data = z.object({ name: z.string().trim().min(1).max(200) }).passthrough().parse(req.body);
    if (JSON.stringify(data).length > 20_000) throw new HttpError(422, "too_large", "The record is too large.");
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO master_records(tenant_id, kind, key, name, data, updated_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id, kind, key) DO UPDATE SET name = $4, data = $5, updated_by = $6, updated_at = now()", [u.tenantId, kind, key, data.name, JSON.stringify(data), u.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `${kind}.saved`, entity: key });
    });
    return { ok: true };
  });
}
