import type { Db } from "./db.js";

/** The one phrase that allows demo data in a production deployment. Deliberately long, so it cannot be set by accident or copied from an example. */
export const PRODUCTION_SEED_OVERRIDE = "I_UNDERSTAND_THIS_CREATES_DEMO_ACCOUNTS";

export type SeedPlan =
  | { run: false; reason: string | null }
  | { run: true; password: string; adminEmail: string | null; big: boolean };

/**
 * Decides whether the demo company, a demo Admin and the large data set may be created at start-up. Pure: it reads only the environment given.
 * Outside production, SEED_DEMO_PASSWORD (12+ characters) is enough. In production nothing is created unless
 * ALLOW_PRODUCTION_DEMO_SEED equals the override phrase, so a leftover SEED_* variable cannot create accounts with a known password.
 */
export function planStartupSeeding(env: Record<string, string | undefined>): SeedPlan {
  const password = env.SEED_DEMO_PASSWORD;
  const wanted = Boolean(password || env.SEED_ADMIN_EMAIL || env.SEED_BIG === "1");
  if (!wanted) return { run: false, reason: null };
  if (env.NODE_ENV === "production" && env.ALLOW_PRODUCTION_DEMO_SEED !== PRODUCTION_SEED_OVERRIDE) {
    return { run: false, reason: "SEED_* variables are set but this is a production deployment, so no demo company or demo accounts were created. Remove them, or see docs/OPERATIONS.md for the explicit override." };
  }
  if (password !== undefined && password.length < 12) throw new Error("SEED_DEMO_PASSWORD must have 12+ characters.");
  if (!password && (env.SEED_ADMIN_EMAIL || env.SEED_BIG === "1")) return { run: false, reason: "SEED_ADMIN_EMAIL / SEED_BIG need SEED_DEMO_PASSWORD; nothing was created." };
  return { run: true, password: password!, adminEmail: env.SEED_ADMIN_EMAIL || null, big: env.SEED_BIG === "1" };
}

export interface Seeders {
  seedDemo(db: Db, o: { password: string }): Promise<unknown>;
  ensureAdmin(db: Db, o: { email: string; password: string }): Promise<boolean>;
  seedBig(db: Db, o: { products?: number; orders?: number }): Promise<{ skipped?: boolean } & Record<string, unknown>>;
}
const real = async (): Promise<Seeders> => ({ ...(await import("./seed.js")), ...(await import("./seed-big.js")) } as unknown as Seeders);

/** Runs after the server is listening. Never prints the password. Failures are logged and do not stop the API. */
export async function runStartupSeeding(db: Db, env: Record<string, string | undefined>, log: (m: string) => void, seeders?: Seeders) {
  const plan = planStartupSeeding(env);
  if (!plan.run) { if (plan.reason) console.error(`[startup] ${plan.reason}`); return plan; }
  if (env.NODE_ENV === "production") console.error("[startup] WARNING: demo seeding is enabled in production by explicit override. Remove ALLOW_PRODUCTION_DEMO_SEED and SEED_* once done.");
  const s = seeders ?? (await real());
  try {
    if (!(await db.query("SELECT 1 FROM tenants LIMIT 1")).rowCount) {
      log("creating the demo company (can take a few minutes on a remote database)");
      await s.seedDemo(db, { password: plan.password });
      log("Demo company created.");
    }
  } catch (e) { console.error(`[startup] demo seed failed: ${(e as Error).message}`); }
  if (plan.adminEmail) {
    try { if (await s.ensureAdmin(db, { email: plan.adminEmail, password: plan.password })) log(`Admin account created for ${plan.adminEmail}`); }
    catch (e) { console.error(`[startup] could not create the admin account: ${(e as Error).message}`); }
  }
  if (plan.big) {
    try {
      log("loading the large demo data set");
      const r = await s.seedBig(db, { products: Number(env.SEED_BIG_PRODUCTS) || undefined, orders: Number(env.SEED_BIG_ORDERS) || undefined });
      log(r.skipped ? "large demo data set already loaded" : `large demo data set loaded: ${JSON.stringify(r)}`);
    } catch (e) { console.error(`[startup] large demo data set failed: ${(e as Error).message}`); }
  }
  return plan;
}

/**
 * The demo floor plan is drawn for a company with the slug "demo". In production that must not happen on its own: a real customer's
 * company is never named "demo", but a leftover demo company should not be touched or "repaired" either. Same override as the seeding.
 */
export function shouldBuildDemoLayouts(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV !== "production" || env.ALLOW_PRODUCTION_DEMO_SEED === PRODUCTION_SEED_OVERRIDE;
}
