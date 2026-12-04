import { getSeed } from "@/data";
import { WAREHOUSES } from "@/lib/constants";
import { createPool, withTx, type Db } from "./db.js";
import { hashPassword } from "./auth/password.js";
import { postMovement } from "./services/ledger.js";
import { buildDemoLayouts } from "./services/demo-layout.js";
import { seedKits } from "@/lib/domain/kitting";
import type { AppRole } from "@/lib/domain/permissions";

const ROLES: AppRole[] = ["Viewer", "Operator", "Supervisor", "Manager", "Admin"];

/** Load the demo dataset into a new tenant. Stock goes in through postMovement so the ledger is complete. */
export async function seedDemo(db: Db, opts: { slug?: string; password: string }) {
  const slug = opts.slug ?? "demo";
  const seed = getSeed();
  const hash = await hashPassword(opts.password);
  const result = await withTx(db, async (tx) => {
    const tenantId = (await tx.query("INSERT INTO tenants(slug, name) VALUES ($1,$2) RETURNING id", [slug, "Stokka demo"])).rows[0].id as string;
    const sites = new Map<string, string>();
    for (const w of WAREHOUSES) sites.set(w.id, (await tx.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,$2,$3) RETURNING id", [tenantId, w.id, w.name])).rows[0].id);
    for (const role of ROLES) {
      const id = (await tx.query("INSERT INTO users(tenant_id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id", [tenantId, `${role.toLowerCase()}@${slug}.test`, `Demo ${role}`, role, hash])).rows[0].id;
      for (const s of sites.values()) await tx.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [id, s]);
    }
    const products = new Map<string, string>();
    for (const p of seed.products) {
      products.set(p.id, (await tx.query(
        `INSERT INTO products(tenant_id, sku, name, barcode, units_per_case, weight_kg, unit_cost, unit_price, min_stock, max_stock)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [tenantId, p.sku, p.name, p.barcode || null, p.unitsPerCase, p.weightKg, p.unitCost, p.unitPrice, p.minStock, Math.max(p.maxStock, p.minStock)])).rows[0].id);
    }
    const locations = new Map<string, string>();
    for (const l of seed.locations) {
      locations.set(l.id, (await tx.query("INSERT INTO locations(tenant_id, site_id, code, type, capacity) VALUES ($1,$2,$3,$4,$5) RETURNING id", [tenantId, sites.get(l.warehouseId), l.code, l.type, l.capacity])).rows[0].id);
    }
    let received = 0;
    for (const r of seed.inventory) {
      if (r.total <= 0 || !products.has(r.productId) || !locations.has(r.locationId)) continue;
      await postMovement(tx, { tenantId, siteId: sites.get(r.warehouseId)!, productId: products.get(r.productId)!, locationId: locations.get(r.locationId)!, lot: r.lot, expiresAt: r.expiresAt ? new Date(r.expiresAt) : null, delta: r.total, reason: "Opening balance", ref: "SEED" });
      received++;
    }
    for (const k of seedKits(seed.products, seed.inventory)) {
      const kid = (await tx.query("INSERT INTO kits(tenant_id, sku, name) VALUES ($1,$2,$3) RETURNING id", [tenantId, k.sku, k.name])).rows[0].id;
      for (const c of k.components) await tx.query("INSERT INTO kit_components(kit_id, tenant_id, product_id, quantity) VALUES ($1,$2,$3,$4) ON CONFLICT (kit_id, product_id) DO UPDATE SET quantity = kit_components.quantity + EXCLUDED.quantity", [kid, tenantId, products.get(c.productId), c.quantity]);
    }
    return { tenantId, products: products.size, locations: locations.size, stockRows: received };
  });
  // The floor plan the location names describe, so the demo opens on a real-looking plan.
  await buildDemoLayouts(db, result.tenantId);
  return result;
}

/** Make sure a real person can sign in as Admin (so password reset emails reach a real inbox). Does nothing if the company is missing or the address already has an account. */
export async function ensureAdmin(db: Db, opts: { slug?: string; email: string; password: string; name?: string }): Promise<boolean> {
  const slug = opts.slug ?? "demo";
  const email = opts.email.trim().toLowerCase();
  const t = (await db.query("SELECT id FROM tenants WHERE slug = $1", [slug])).rows[0];
  if (!t) return false;
  if ((await db.query("SELECT 1 FROM users WHERE tenant_id = $1 AND email = $2", [t.id, email])).rowCount) return false;
  const hash = await hashPassword(opts.password);
  await withTx(db, async (tx) => {
    const id = (await tx.query("INSERT INTO users(tenant_id, email, name, role, password_hash) VALUES ($1,$2,$3,'Admin',$4) RETURNING id", [t.id, email, opts.name ?? "Admin", hash])).rows[0].id;
    await tx.query("INSERT INTO user_sites(user_id, site_id) SELECT $1, id FROM sites WHERE tenant_id = $2", [id, t.id]);
  });
  return true;
}

if (process.argv[1]?.endsWith("seed.ts")) {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 12) { console.error("Set SEED_PASSWORD (12+ characters)."); process.exit(1); }
  const db = createPool();
  seedDemo(db, { slug: process.env.SEED_TENANT, password }).then((r) => { console.log(r); return db.end(); }).catch((e) => { console.error(e); process.exit(1); });
}
