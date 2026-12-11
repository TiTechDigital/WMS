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

import { PRODUCTION_SANDBOX_OVERRIDE, planReviewerSandbox, runReviewerSandbox } from "../src/reviewer-sandbox.js";

describe("reviewer sandbox at start-up", () => {
  const pw = "a-long-enough-password-1";
  it("plans nothing without a password, needs the override phrase in production, and refuses a short password", () => {
    expect(planReviewerSandbox({})).toEqual({ run: false, reason: null });
    expect(planReviewerSandbox({ NODE_ENV: "production", REVIEWER_SANDBOX_PASSWORD: pw })).toMatchObject({ run: false });
    expect(planReviewerSandbox({ NODE_ENV: "production", REVIEWER_SANDBOX_PASSWORD: pw, ALLOW_REVIEWER_SANDBOX: "yes" })).toMatchObject({ run: false });
    expect(planReviewerSandbox({ NODE_ENV: "production", REVIEWER_SANDBOX_PASSWORD: pw, ALLOW_REVIEWER_SANDBOX: PRODUCTION_SANDBOX_OVERRIDE })).toEqual({ run: true, password: pw });
    expect(planReviewerSandbox({ NODE_ENV: "test", REVIEWER_SANDBOX_PASSWORD: pw })).toEqual({ run: true, password: pw });
    expect(() => planReviewerSandbox({ REVIEWER_SANDBOX_PASSWORD: "short" })).toThrow(/16/);
  });

  describe("with a database", () => {
    let db: Db, app: FastifyInstance;
    beforeAll(async () => { db = createPool(); app = buildApp(runtimeDb()); await app.ready(); });
    beforeEach(async () => { await resetDb(db); });
    afterAll(async () => { await app.close(); await db.end(); });
    it("creates the company once with the given password, never logs it, and does nothing the second time", async () => {
      const lines: string[] = [];
      const env = { NODE_ENV: "production", REVIEWER_SANDBOX_PASSWORD: pw, ALLOW_REVIEWER_SANDBOX: PRODUCTION_SANDBOX_OVERRIDE };
      await runReviewerSandbox(db, env, (m) => lines.push(m));
      expect(lines.join("\n")).toContain("created");
      expect(lines.join("\n")).not.toContain(pw);
      expect((await login(app, `manager@${SANDBOX_SLUG}.test`, SANDBOX_SLUG, pw)).res.statusCode).toBe(200);
      const before = (await db.query("SELECT count(*)::int AS n FROM users")).rows[0].n;
      await runReviewerSandbox(db, env, (m) => lines.push(m));
      expect(lines.join("\n")).toContain("already exists");
      expect((await db.query("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(before);
    });
    it("creates nothing in production without the override", async () => {
      await runReviewerSandbox(db, { NODE_ENV: "production", REVIEWER_SANDBOX_PASSWORD: pw }, () => undefined);
      expect((await db.query("SELECT 1 FROM tenants WHERE slug = $1", [SANDBOX_SLUG])).rowCount).toBe(0);
    });
  });
});
