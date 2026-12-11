import { randomBytes } from "node:crypto";
import { createPool, type Db } from "./db.js";
import { seedDemo } from "./seed.js";

export const SANDBOX_SLUG = "stokka-review";

/**
 * A separate company for the people who review the Claude connector: the demo dataset (synthetic products, locations, stock, kits and a floor plan)
 * with one account per role. Nothing in it is real. The password is random and returned once; hand it over only when a reviewer asks for access
 * (by email), never in a form or a repository. Run with the OWNER database role. Refuses to run twice.
 */
export async function createReviewerSandbox(db: Db, givenPassword?: string) {
  if ((await db.query("SELECT 1 FROM tenants WHERE slug = $1", [SANDBOX_SLUG])).rowCount) throw new Error(`company '${SANDBOX_SLUG}' already exists, nothing changed`);
  const password = givenPassword ?? randomBytes(18).toString("base64url"); // random, 24 characters, unless the operator supplied one
  const r = await seedDemo(db, { slug: SANDBOX_SLUG, password });
  await db.query("UPDATE tenants SET name = 'Stokka reviewer sandbox (sample data)' WHERE id = $1", [r.tenantId]);
  const users = (await db.query("SELECT email, role FROM users WHERE tenant_id = $1 ORDER BY CASE role WHEN 'Admin' THEN 1 WHEN 'Manager' THEN 2 WHEN 'Supervisor' THEN 3 WHEN 'Operator' THEN 4 ELSE 5 END", [r.tenantId])).rows as { email: string; role: string }[];
  return { company: SANDBOX_SLUG, password, users, products: r.products, locations: r.locations, stockRows: r.stockRows };
}

/** The phrase that allows the sample accounts in a production deployment. Long on purpose, so a leftover variable cannot create accounts by accident. */
export const PRODUCTION_SANDBOX_OVERRIDE = "I_UNDERSTAND_THIS_CREATES_SAMPLE_ACCOUNTS";

export type SandboxPlan = { run: false; reason: string | null } | { run: true; password: string };

/** Pure: whether start-up should create the reviewer sandbox, from the environment given. In production the override phrase is also required. */
export function planReviewerSandbox(env: Record<string, string | undefined>): SandboxPlan {
  const password = env.REVIEWER_SANDBOX_PASSWORD;
  if (!password) return { run: false, reason: null };
  if (env.NODE_ENV === "production" && env.ALLOW_REVIEWER_SANDBOX !== PRODUCTION_SANDBOX_OVERRIDE) {
    return { run: false, reason: "REVIEWER_SANDBOX_PASSWORD is set but this is a production deployment without ALLOW_REVIEWER_SANDBOX, so nothing was created. Remove the variable or set the override." };
  }
  if (password.length < 16) throw new Error("REVIEWER_SANDBOX_PASSWORD must have 16+ characters.");
  return { run: true, password };
}

/**
 * Runs after the server is listening, with the owner database role. Creates the sandbox once; if it already exists it does nothing.
 * Never prints the password. A failure is logged and does not stop the API.
 */
export async function runReviewerSandbox(db: Db, env: Record<string, string | undefined>, log: (m: string) => void) {
  const plan = planReviewerSandbox(env);
  if (!plan.run) { if (plan.reason) console.error(`[startup] ${plan.reason}`); return plan; }
  try {
    if ((await db.query("SELECT 1 FROM tenants WHERE slug = $1", [SANDBOX_SLUG])).rowCount) log(`reviewer sandbox '${SANDBOX_SLUG}' already exists: nothing changed. Remove REVIEWER_SANDBOX_PASSWORD and ALLOW_REVIEWER_SANDBOX.`);
    else {
      const r = await createReviewerSandbox(db, plan.password);
      log(`reviewer sandbox '${r.company}' created: ${r.users.length} accounts, ${r.products} products. Remove REVIEWER_SANDBOX_PASSWORD and ALLOW_REVIEWER_SANDBOX now.`);
    }
  } catch (e) { console.error(`[startup] reviewer sandbox failed: ${(e as Error).message}`); }
  return plan;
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
