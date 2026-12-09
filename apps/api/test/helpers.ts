import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool, type Db } from "../src/db.js";
import { hashPassword } from "../src/auth/password.js";
import type { AppRole } from "@/lib/domain/permissions";

/** The role the application runs as in these tests: no ownership, no BYPASSRLS, no SUPERUSER (see migration 034). Tests that seed or inspect use the owner pool instead. */
export const APP_ROLE = "wms_app";
let runtime: Db | null = null;
export const runtimeDb = (): Db => (runtime ??= createPool(undefined, { role: APP_ROLE }));

export const PASSWORD = "correct horse battery";

export interface World {
  tenantId: string; siteId: string; productId: string; locationId: string; location2Id: string;
  users: Record<AppRole, { id: string; email: string }>;
}

export async function resetDb(db: Db) {
  await db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log, rate_hits RESTART IDENTITY CASCADE; COMMIT");
}

/** One tenant with one site, one product, two locations and a user of every role who can work in the site. */
export async function seedWorld(db: Db, slug = "acme"): Promise<World> {
  const t = (await db.query("INSERT INTO tenants(slug, name) VALUES ($1, $2) RETURNING id", [slug, `${slug} Ltd`])).rows[0].id as string;
  const s = (await db.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,'ATL','Atlanta') RETURNING id", [t])).rows[0].id as string;
  const p = (await db.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1,'WIDGET-1','Widget') RETURNING id", [t])).rows[0].id as string;
  const l1 = (await db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,'A-01','pick-bin') RETURNING id", [t, s])).rows[0].id as string;
  const l2 = (await db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,'B-01','pallet') RETURNING id", [t, s])).rows[0].id as string;
  const hash = await hashPassword(PASSWORD);
  const users = {} as World["users"];
  for (const role of ["Viewer", "Operator", "Supervisor", "Manager", "Admin"] as AppRole[]) {
    const email = `${role.toLowerCase()}@${slug}.test`;
    const id = (await db.query("INSERT INTO users(tenant_id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id", [t, email, `Test ${role}`, role, hash])).rows[0].id as string;
    await db.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [id, s]);
    users[role] = { id, email };
  }
  return { tenantId: t, siteId: s, productId: p, locationId: l1, location2Id: l2, users };
}

export function useApp() {
  const ctx = {} as { db: Db; app: FastifyInstance; world: World };
  beforeAll(async () => {
    ctx.db = createPool();
    ctx.app = buildApp(runtimeDb());
    await ctx.app.ready();
  });
  beforeEach(async () => {
    await resetDb(ctx.db);
    ctx.world = await seedWorld(ctx.db);
  });
  afterAll(async () => {
    await ctx.app.close();
    await ctx.db.end();
  });
  return ctx;
}

/** Sign in and return a cookie header for later requests. */
export async function login(app: FastifyInstance, email: string, tenant = "acme", password = PASSWORD) {
  const res = await app.inject({ method: "POST", url: "/auth/login", payload: { tenant, email, password } });
  const set = res.headers["set-cookie"];
  const cookie = (Array.isArray(set) ? set[0] : set)?.split(";")[0];
  return { res, cookie: cookie ?? "" };
}
