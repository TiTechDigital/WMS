import { randomBytes } from "node:crypto";
import { createPool, type Db } from "./db.js";
import { seedDemo } from "./seed.js";

export const SANDBOX_SLUG = "stokka-review";

/**
 * A separate company for the people who review the Claude connector: the demo dataset (synthetic products, locations, stock, kits and a floor plan)
 * with one account per role. Nothing in it is real. The password is random and returned once; hand it over only when a reviewer asks for access
 * (by email), never in a form or a repository. Run with the OWNER database role. Refuses to run twice.
 */
export async function createReviewerSandbox(db: Db) {
  if ((await db.query("SELECT 1 FROM tenants WHERE slug = $1", [SANDBOX_SLUG])).rowCount) throw new Error(`company '${SANDBOX_SLUG}' already exists, nothing changed`);
  const password = randomBytes(18).toString("base64url"); // 24 characters
  const r = await seedDemo(db, { slug: SANDBOX_SLUG, password });
  await db.query("UPDATE tenants SET name = 'Stokka reviewer sandbox (sample data)' WHERE id = $1", [r.tenantId]);
  const users = (await db.query("SELECT email, role FROM users WHERE tenant_id = $1 ORDER BY CASE role WHEN 'Admin' THEN 1 WHEN 'Manager' THEN 2 WHEN 'Supervisor' THEN 3 WHEN 'Operator' THEN 4 ELSE 5 END", [r.tenantId])).rows as { email: string; role: string }[];
  return { company: SANDBOX_SLUG, password, users, products: r.products, locations: r.locations, stockRows: r.stockRows };
}

if (process.argv[1]?.endsWith("reviewer-sandbox.ts")) {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  const db = createPool(url);
  createReviewerSandbox(db)
    .then((r) => {
      console.log(`Created company '${r.company}': ${r.products} products, ${r.locations} locations, ${r.stockRows} stock rows.`);
      for (const u of r.users) console.log(`  ${u.role.padEnd(10)} ${u.email}`);
      console.log(`Password for all of them (shown once, store it safely): ${r.password}`);
      return db.end();
    })
    .catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
}
