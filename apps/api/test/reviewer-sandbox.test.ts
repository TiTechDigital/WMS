import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createPool, type Db } from "../src/db.js";
import { createReviewerSandbox, SANDBOX_SLUG } from "../src/reviewer-sandbox.js";
import { login, resetDb, runtimeDb } from "./helpers.js";

describe("reviewer sandbox company", () => {
  let db: Db, app: FastifyInstance;
  beforeAll(async () => { db = createPool(); app = buildApp(runtimeDb()); await app.ready(); });
  beforeEach(async () => { await resetDb(db); });
  afterAll(async () => { await app.close(); await db.end(); });

  it("creates a company with one account per role and a random password, and refuses to run twice", async () => {
    const r = await createReviewerSandbox(db);
    expect(r.users.map((u) => u.role)).toEqual(["Admin", "Manager", "Supervisor", "Operator", "Viewer"]);
    expect(r.users.every((u) => u.email.endsWith(`@${SANDBOX_SLUG}.test`))).toBe(true);
    expect(r.password.length).toBeGreaterThanOrEqual(24);
    expect(r.products).toBeGreaterThan(5);
    expect(r.stockRows).toBeGreaterThan(5);
    await expect(createReviewerSandbox(db)).rejects.toThrow(/already exists/);
    for (const u of r.users) expect((await login(app, u.email, SANDBOX_SLUG, r.password)).res.statusCode, u.role).toBe(200);
    expect((await login(app, r.users[0].email, SANDBOX_SLUG, "wrong password here")).res.statusCode).toBe(401);
    const name = (await db.query("SELECT name FROM tenants WHERE slug = $1", [SANDBOX_SLUG])).rows[0].name;
    expect(name).toContain("sample data");
  });
});
