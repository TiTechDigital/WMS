import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createPool, runAsTenant, withTx, type Db } from "../src/db.js";
import { APP_ROLE, login, resetDb, seedWorld, type World } from "./helpers.js";

// Two companies, one database. The owner pool seeds and inspects; the runtime pool is the restricted role the application runs as.
let owner: Db, app: Db, one: Db, api: FastifyInstance, A: World, B: World;
beforeAll(async () => {
  owner = createPool();
  app = createPool(undefined, { role: APP_ROLE });
  one = createPool(undefined, { role: APP_ROLE }); // replaced below by a one-connection pool
  await one.end();
  one = new (app.constructor as new (o: object) => Db)({ connectionString: process.env.DATABASE_URL, max: 1, options: `-c role=${APP_ROLE}` });
  api = buildApp(app);
  await api.ready();
});
afterAll(async () => { await api.close(); await one.end(); await owner.end(); });
beforeEach(async () => { await resetDb(owner); A = await seedWorld(owner, "acme"); B = await seedWorld(owner, "beta"); });

describe("the runtime role", () => {
  it("is not a superuser, cannot bypass RLS, and owns nothing", async () => {
    const r = (await owner.query("SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = $1", [APP_ROLE])).rows[0];
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
    expect((await owner.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = $1", [APP_ROLE])).rowCount).toBe(0);
    expect((await owner.query("SELECT 1 FROM pg_proc p JOIN pg_roles o ON o.oid = p.proowner WHERE o.rolname = $1", [APP_ROLE])).rowCount).toBe(0);
  });

  it("has no TRUNCATE/TRIGGER/REFERENCES anywhere, and cannot change or delete the append-only tables", async () => {
    const tables = (await owner.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows.map((x) => x.tablename as string);
    for (const t of tables) for (const p of ["TRUNCATE", "TRIGGER", "REFERENCES"]) {
      expect((await owner.query("SELECT has_table_privilege($1, $2, $3) AS ok", [APP_ROLE, t, p])).rows[0].ok, `${p} on ${t}`).toBe(false);
    }
    for (const t of ["audit_log", "ledger", "serial_events"]) {
      expect((await owner.query("SELECT has_table_privilege($1, $2, 'SELECT') AS s, has_table_privilege($1, $2, 'INSERT') AS i, has_table_privilege($1, $2, 'UPDATE') AS u, has_table_privilege($1, $2, 'DELETE') AS d", [APP_ROLE, t])).rows[0]).toEqual({ s: true, i: true, u: false, d: false });
    }
    expect((await owner.query("SELECT has_table_privilege($1, 'schema_migrations', 'SELECT') AS s", [APP_ROLE])).rows[0].s).toBe(false);
    expect((await owner.query("SELECT has_table_privilege($1, 'tenants', 'INSERT') AS i, has_table_privilege($1, 'tenants', 'DELETE') AS d", [APP_ROLE])).rows[0]).toEqual({ i: false, d: false });
  });

  it("is refused the destructive statements, even inside its own company", async () => {
    await runAsTenant(A.tenantId, async () => {
      await expect(app.query("TRUNCATE products")).rejects.toThrow(/permission denied/);
      await expect(app.query("UPDATE audit_log SET action = 'x'")).rejects.toThrow(/permission denied/);
      await expect(app.query("DELETE FROM ledger")).rejects.toThrow(/permission denied/);
      await expect(app.query("DROP TABLE products")).rejects.toThrow(/must be owner/);
      await expect(app.query("ALTER TABLE products DISABLE ROW LEVEL SECURITY")).rejects.toThrow(/must be owner/);
      await expect(app.query("SET ROLE postgres")).rejects.toThrow();
    });
  });
});

describe("coverage guard", () => {
  it("every table is either tenant-scoped, user-scoped, or deliberately special: RLS is on and a policy exists", async () => {
    const special = new Set(["schema_migrations"]);
    const tables = (await owner.query("SELECT c.relname, c.relrowsecurity AS rls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'")).rows;
    const policies = new Set((await owner.query("SELECT tablename FROM pg_policies WHERE schemaname = 'public'")).rows.map((x) => x.tablename as string));
    const missing = tables.filter((t) => !special.has(t.relname) && (!t.rls || !policies.has(t.relname))).map((t) => t.relname);
    expect(missing, "tables without RLS and a policy").toEqual([]);
    expect(tables.find((t) => t.relname === "schema_migrations")!.rls).toBe(false);
  });
  it("a table added later is covered by apply_rls()", async () => {
    await owner.query("CREATE TABLE rls_probe (id serial PRIMARY KEY, tenant_id uuid NOT NULL)");
    try {
      await owner.query("SELECT apply_rls()");
      expect((await owner.query("SELECT relrowsecurity FROM pg_class WHERE relname = 'rls_probe'")).rows[0].relrowsecurity).toBe(true);
      expect((await owner.query("SELECT 1 FROM pg_policies WHERE tablename = 'rls_probe'")).rowCount).toBe(1);
    } finally { await owner.query("DROP TABLE rls_probe"); }
  });
});

describe("tenant isolation", () => {
  it("fails closed: with no company set, nothing is visible and nothing can be written", async () => {
    for (const t of ["products", "inventory", "locations", "users", "tenants", "sites", "sessions", "orders", "audit_log"]) {
      expect(Number((await app.query(`SELECT count(*) AS n FROM ${t}`)).rows[0].n), t).toBe(0);
    }
    await expect(app.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1, 'X', 'X')", [A.tenantId])).rejects.toThrow(/row-level security/);
  });

  it("a company sees only its own rows, even when it asks for another's by id", async () => {
    const mine = await runAsTenant(A.tenantId, () => app.query("SELECT tenant_id FROM products"));
    expect(mine.rowCount).toBeGreaterThan(0);
    expect(new Set(mine.rows.map((r) => r.tenant_id))).toEqual(new Set([A.tenantId]));
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT 1 FROM products WHERE tenant_id = $1", [B.tenantId]))).rowCount).toBe(0);
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT 1 FROM products WHERE id = $1", [B.productId]))).rowCount).toBe(0);
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT 1 FROM tenants WHERE id = $1", [B.tenantId]))).rowCount).toBe(0);
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT 1 FROM users WHERE tenant_id = $1", [B.tenantId]))).rowCount).toBe(0);
  });

  it("cannot write into, move rows to, change or delete another company's data", async () => {
    await runAsTenant(A.tenantId, async () => {
      await expect(app.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1, 'EVIL', 'x')", [B.tenantId])).rejects.toThrow(/row-level security/);
      await expect(app.query("UPDATE products SET tenant_id = $1", [B.tenantId])).rejects.toThrow(/row-level security/);
      expect((await app.query("UPDATE products SET name = 'hacked' WHERE id = $1", [B.productId])).rowCount).toBe(0);
      expect((await app.query("DELETE FROM products WHERE id = $1", [B.productId])).rowCount).toBe(0);
      expect((await app.query("UPDATE tenants SET name = 'hacked' WHERE id = $1", [B.tenantId])).rowCount).toBe(0);
      await expect(app.query("INSERT INTO tenants(slug, name) VALUES ('new', 'New')")).rejects.toThrow(/permission denied/);
    });
    expect((await owner.query("SELECT name FROM products WHERE id = $1", [B.productId])).rows[0].name).not.toBe("hacked");
    expect((await owner.query("SELECT 1 FROM products WHERE sku = 'EVIL'")).rowCount).toBe(0);
  });

  it("a user-linked table is scoped through its user: sessions of another company are invisible", async () => {
    await login(api, A.users.Admin.email, "acme"); await login(api, B.users.Admin.email, "beta");
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT u.tenant_id FROM sessions s JOIN users u ON u.id = s.user_id"))).rows.every((r) => r.tenant_id === A.tenantId)).toBe(true);
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.tenant_id = $1", [B.tenantId]))).rowCount).toBe(0);
    await runAsTenant(A.tenantId, async () => {
      expect((await app.query("DELETE FROM sessions")).rowCount).toBe(1); // only its own
    });
    expect(Number((await owner.query("SELECT count(*) AS n FROM sessions")).rows[0].n)).toBe(1);
  });

  it("the pre-login functions answer one narrow question each", async () => {
    const r = await app.query("SELECT * FROM auth_login_user('acme', $1)", [A.users.Admin.email]);
    expect(r.rowCount).toBe(1);
    expect(Object.keys(r.rows[0]).sort()).toEqual(["active", "email", "failed_logins", "id", "locked_until", "name", "password_hash", "tenant_id"]);
    expect((await app.query("SELECT * FROM auth_login_user('acme', 'nobody@x.test')")).rowCount).toBe(0);
    expect((await app.query("SELECT * FROM auth_session_user('not-a-token')")).rowCount).toBe(0);
    expect((await app.query("SELECT * FROM auth_agent($1)", ["00000000-0000-0000-0000-000000000000"])).rowCount).toBe(0);
  });
});

describe("negative control", () => {
  it("the isolation checks do detect a table whose RLS is switched off", async () => {
    await owner.query("ALTER TABLE products DISABLE ROW LEVEL SECURITY");
    try {
      const seen = await runAsTenant(A.tenantId, () => app.query("SELECT DISTINCT tenant_id FROM products"));
      expect(seen.rows.length, "with RLS off the other company's rows leak: proof the tests above would catch it").toBe(2);
    } finally { await owner.query("ALTER TABLE products ENABLE ROW LEVEL SECURITY"); }
    expect((await runAsTenant(A.tenantId, () => app.query("SELECT DISTINCT tenant_id FROM products"))).rows.length).toBe(1);
  });
});

describe("the setting never leaks between users of a pooled connection", () => {
  const setting = async (db: Db) => (await db.query("SELECT current_setting('app.tenant_id', true) AS v")).rows[0].v as string | null;
  it("is transaction-local: gone after a statement, after an error, and after withTx", async () => {
    // One connection only: every statement below reuses it, so a leak would be visible.
    expect(await runAsTenant(A.tenantId, () => one.query("SELECT current_setting('app.tenant_id', true) AS v")).then((r) => r.rows[0].v)).toBe(A.tenantId);
    expect([null, ""]).toContain(await setting(one));
    expect(Number((await one.query("SELECT count(*) AS n FROM products")).rows[0].n)).toBe(0);

    await expect(runAsTenant(A.tenantId, () => one.query("SELECT * FROM no_such_table"))).rejects.toThrow();
    expect([null, ""]).toContain(await setting(one));

    await runAsTenant(B.tenantId, () => withTx(one, async (tx) => { expect((await tx.query("SELECT current_setting('app.tenant_id', true) AS v")).rows[0].v).toBe(B.tenantId); }));
    expect([null, ""]).toContain(await setting(one));
    await expect(runAsTenant(B.tenantId, () => withTx(one, async () => { throw new Error("boom"); }))).rejects.toThrow("boom");
    expect([null, ""]).toContain(await setting(one));
    expect(Number((await one.query("SELECT count(*) AS n FROM products")).rows[0].n)).toBe(0);
  });

  it("concurrent requests of two companies on a small pool never see each other's rows", async () => {
    const jobs = Array.from({ length: 60 }, (_, i) => {
      const w = i % 2 ? A : B;
      return runAsTenant(w.tenantId, async () => {
        const rows = (await app.query("SELECT DISTINCT tenant_id FROM products")).rows;
        await new Promise((r) => setTimeout(r, Math.random() * 5));
        const again = (await app.query("SELECT DISTINCT tenant_id FROM locations")).rows;
        return [...rows, ...again].every((r) => r.tenant_id === w.tenantId);
      });
    });
    expect((await Promise.all(jobs)).every(Boolean)).toBe(true);
  });
});

describe("through the API", () => {
  it("one company's Admin cannot read or change another company's records by id", async () => {
    const a = (await login(api, A.users.Admin.email, "acme")).cookie;
    const get = (url: string) => api.inject({ method: "GET", url, headers: { cookie: a } });
    expect((await get(`/sites/${B.siteId}/locations`)).statusCode).toBe(404);
    expect((await get(`/sites/${A.siteId}/locations`)).statusCode).toBe(200);
    const res = await api.inject({ method: "PATCH", url: `/users/${B.users.Viewer.id}`, headers: { cookie: a }, payload: { name: "x" } });
    expect(res.statusCode).toBe(404);
    expect((await owner.query("SELECT name FROM users WHERE id = $1", [B.users.Viewer.id])).rows[0].name).not.toBe("x");
  });
});
