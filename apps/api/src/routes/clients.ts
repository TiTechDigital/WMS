import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requirePermission } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { withTx } from "../db.js";

const Rate = z.number().min(0).max(100000).nullable();
const Terms = z.object({
  perPickLine: Rate, perUnit: Rate, perCarton: Rate,
  freightMarkupPct: z.number().min(0).max(100).nullable(), taxPct: z.number().min(0).max(50).nullable(), minimumCharge: Rate,
  storagePerPalletDay: Rate, storagePerUnitDay: Rate,
  minShelfLifeDays: z.number().int().min(0).max(3650),
}).strict();

const COLS = `customer, per_pick_line::float8 AS "perPickLine", per_unit::float8 AS "perUnit", per_carton::float8 AS "perCarton", freight_markup_pct::float8 AS "freightMarkupPct", tax_pct::float8 AS "taxPct",
  minimum_charge::float8 AS "minimumCharge", storage_per_pallet_day::float8 AS "storagePerPalletDay", storage_per_unit_day::float8 AS "storagePerUnitDay", min_shelf_life_days AS "minShelfLifeDays"`;

/** Per-client terms for 3PL work: their own rates (anything left empty uses the company rate card) and allocation rules. */
export function clientRoutes(app: FastifyInstance, db: Db) {
  /** Every client the company knows: owners of products, clients with terms, and portal logins. */
  app.get("/clients", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const { rows } = await db.query(
      `WITH names AS (
         SELECT owner AS customer FROM products WHERE tenant_id = $1 AND owner <> ''
         UNION SELECT customer FROM client_terms WHERE tenant_id = $1
         UNION SELECT portal_customer FROM users WHERE tenant_id = $1 AND portal_customer IS NOT NULL)
       SELECT n.customer,
              (SELECT count(*)::int FROM products p WHERE p.tenant_id = $1 AND p.owner = n.customer) AS products,
              (SELECT count(*)::int FROM users x WHERE x.tenant_id = $1 AND x.portal_customer = n.customer AND x.active) AS "portalUsers",
              (SELECT row_to_json(c) FROM (SELECT ${COLS.replace(/^customer, /, "")} FROM client_terms t WHERE t.tenant_id = $1 AND t.customer = n.customer) c) AS terms
         FROM names n ORDER BY n.customer`, [u.tenantId]);
    return { clients: rows };
  });

  app.put("/clients/:customer/terms", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const { customer } = z.object({ customer: z.string().trim().min(1).max(200) }).parse(req.params);
    const t = Terms.parse(req.body);
    if (Object.entries(t).some(([k, v]) => k !== "minShelfLifeDays" && v !== null && (typeof v !== "number" || !Number.isFinite(v)))) throw new HttpError(422, "invalid_terms", "Rates must be numbers.");
    await db.query(
      `INSERT INTO client_terms(tenant_id, customer, per_pick_line, per_unit, per_carton, freight_markup_pct, tax_pct, minimum_charge, storage_per_pallet_day, storage_per_unit_day, min_shelf_life_days)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (tenant_id, customer) DO UPDATE SET per_pick_line=$3, per_unit=$4, per_carton=$5, freight_markup_pct=$6, tax_pct=$7, minimum_charge=$8, storage_per_pallet_day=$9, storage_per_unit_day=$10, min_shelf_life_days=$11, updated_at=now()`,
      [u.tenantId, customer, t.perPickLine, t.perUnit, t.perCarton, t.freightMarkupPct, t.taxPct, t.minimumCharge, t.storagePerPalletDay, t.storagePerUnitDay, t.minShelfLifeDays]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "client.terms_changed", entity: customer, details: t });
    return { ok: true };
  });

  app.delete("/clients/:customer/terms", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const { customer } = z.object({ customer: z.string().trim().min(1).max(200) }).parse(req.params);
    if (!(await db.query("DELETE FROM client_terms WHERE tenant_id = $1 AND customer = $2", [u.tenantId, customer])).rowCount) throw notFound("Client terms");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "client.terms_removed", entity: customer });
    return { ok: true };
  });

  /** One client's terms and the SKUs it owns. */
  app.get("/clients/:customer", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const { customer } = z.object({ customer: z.string().trim().min(1).max(200) }).parse(req.params);
    const terms = (await db.query(`SELECT ${COLS.replace(/^customer, /, "")} FROM client_terms WHERE tenant_id = $1 AND customer = $2`, [u.tenantId, customer])).rows[0] ?? null;
    const skus = (await db.query("SELECT sku FROM products WHERE tenant_id = $1 AND owner = $2 ORDER BY sku", [u.tenantId, customer])).rows.map((r) => r.sku as string);
    return { customer, terms, skus };
  });

  /**
   * Say which SKUs belong to a client: the list replaces what it owned before (SKUs left out go back to the company).
   * A SKU that belongs to another client is refused, so ownership is never taken over by accident.
   */
  app.put("/clients/:customer/products", async (req) => {
    const u = requirePermission(req, "catalog.edit");
    const { customer } = z.object({ customer: z.string().trim().min(1).max(200) }).parse(req.params);
    const { skus } = z.object({ skus: z.array(z.string().trim().min(1).max(40)).max(5000) }).parse(req.body);
    const want = [...new Set(skus.map((x) => x.toUpperCase()))];
    return withTx(db, async (tx) => {
      const found = (await tx.query("SELECT sku, owner FROM products WHERE tenant_id = $1 AND sku = ANY($2::text[]) FOR UPDATE", [u.tenantId, want])).rows as { sku: string; owner: string }[];
      const unknown = want.filter((x) => !found.some((f) => f.sku === x));
      if (unknown.length) throw new HttpError(422, "unknown_sku", `No product has the SKU ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? " …" : ""}.`);
      const taken = found.filter((f) => f.owner !== "" && f.owner !== customer);
      if (taken.length) throw conflict("owned_by_other_client", `${taken[0].sku} already belongs to ${taken[0].owner}.${taken.length > 1 ? ` (${taken.length - 1} more)` : ""}`);
      const released = (await tx.query("UPDATE products SET owner = '' WHERE tenant_id = $1 AND owner = $2 AND NOT (sku = ANY($3::text[]))", [u.tenantId, customer, want])).rowCount ?? 0;
      const assigned = (await tx.query("UPDATE products SET owner = $2 WHERE tenant_id = $1 AND sku = ANY($3::text[]) AND owner <> $2", [u.tenantId, customer, want])).rowCount ?? 0;
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "client.products_set", entity: customer, details: { assigned, released, total: want.length } });
      return { assigned, released, total: want.length };
    });
  });
}
