import { createPool, withTx, type Db } from "./db.js";
import { hashPassword } from "./auth/password.js";

/**
 * Production onboarding of one customer: a company (tenant), one warehouse (site) with starter locations, and its first Admin.
 * Run with the OWNER database role (MIGRATION_DATABASE_URL): the restricted runtime role cannot create companies.
 * Refuses to touch a company that already exists, so it is safe to run twice.
 */
export interface OnboardOptions { slug: string; name: string; siteCode: string; siteName: string; adminEmail: string; adminName?: string; password: string; bins?: number }

export async function onboardTenant(db: Db, o: OnboardOptions) {
  if (!/^[a-z0-9-]{2,40}$/.test(o.slug)) throw new Error("slug: 2-40 characters, lowercase letters, digits and dashes");
  if (!/^\S+@\S+\.\S+$/.test(o.adminEmail)) throw new Error("adminEmail is not an email address");
  if (o.password.length < 12) throw new Error("password needs 12+ characters");
  if ((await db.query("SELECT 1 FROM tenants WHERE slug = $1", [o.slug])).rowCount) throw new Error(`company '${o.slug}' already exists, nothing changed`);
  const hash = await hashPassword(o.password);
  const bins = Math.min(Math.max(o.bins ?? 20, 1), 200);
  return withTx(db, async (tx) => {
    const tenantId = (await tx.query("INSERT INTO tenants(slug, name) VALUES ($1,$2) RETURNING id", [o.slug, o.name])).rows[0].id as string;
    const siteId = (await tx.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,$2,$3) RETURNING id", [tenantId, o.siteCode, o.siteName])).rows[0].id as string;
    const loc = (code: string, type: string) => tx.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,$3,$4)", [tenantId, siteId, code, type]);
    await loc("DOCK-01", "dock");
    await loc("STAGE-01", "staging");
    for (let i = 1; i <= bins; i++) await loc(`A-${String(i).padStart(3, "0")}`, "pick-bin");
    const userId = (await tx.query("INSERT INTO users(tenant_id, email, name, role, password_hash) VALUES ($1,$2,$3,'Admin',$4) RETURNING id", [tenantId, o.adminEmail.trim().toLowerCase(), o.adminName ?? "Admin", hash])).rows[0].id as string;
    await tx.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [userId, siteId]);
    return { tenantId, siteId, userId, locations: bins + 2 };
  });
}

if (process.argv[1]?.endsWith("onboard.ts")) {
  const e = process.env;
  const url = e.MIGRATION_DATABASE_URL;
  const need = ["ONBOARD_SLUG", "ONBOARD_NAME", "ONBOARD_ADMIN_EMAIL", "ONBOARD_PASSWORD"].filter((k) => !e[k]);
  if (!url || need.length) { console.error(`Set MIGRATION_DATABASE_URL (owner role) and ${need.join(", ") || "the ONBOARD_* variables"}. Optional: ONBOARD_SITE_CODE, ONBOARD_SITE_NAME, ONBOARD_BINS.`); process.exit(1); }
  const db = createPool(url);
  onboardTenant(db, { slug: e.ONBOARD_SLUG!, name: e.ONBOARD_NAME!, siteCode: e.ONBOARD_SITE_CODE ?? "MAIN", siteName: e.ONBOARD_SITE_NAME ?? "Main warehouse", adminEmail: e.ONBOARD_ADMIN_EMAIL!, password: e.ONBOARD_PASSWORD!, bins: e.ONBOARD_BINS ? Number(e.ONBOARD_BINS) : undefined })
    .then((r) => { console.log(`Onboarded '${e.ONBOARD_SLUG}': ${r.locations} locations, admin ${e.ONBOARD_ADMIN_EMAIL}`); return db.end(); })
    .catch((err) => { console.error(String(err.message ?? err)); process.exit(1); });
}
