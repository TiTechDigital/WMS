import { describe, expect, it, vi } from "vitest";
import { createPool } from "../src/db.js";
import { planStartupSeeding, runStartupSeeding, shouldBuildDemoLayouts, PRODUCTION_SEED_OVERRIDE, type Seeders } from "../src/startup-seed.js";

const PW = "a-long-demo-password";
const fakes = () => ({ seedDemo: vi.fn(async () => ({})), ensureAdmin: vi.fn(async () => true), seedBig: vi.fn(async () => ({})) }) satisfies Seeders;

describe("demo seeding policy", () => {
  it("does nothing when no SEED_* variable is set", () => {
    expect(planStartupSeeding({ NODE_ENV: "production" })).toEqual({ run: false, reason: null });
  });
  it("is blocked in production even with a valid password and admin email", () => {
    for (const env of [{ SEED_DEMO_PASSWORD: PW }, { SEED_DEMO_PASSWORD: PW, SEED_ADMIN_EMAIL: "a@b.test" }, { SEED_DEMO_PASSWORD: PW, SEED_BIG: "1" }, { SEED_ADMIN_EMAIL: "a@b.test" }]) {
      const p = planStartupSeeding({ NODE_ENV: "production", ...env });
      expect(p.run).toBe(false);
      expect((p as { reason: string }).reason).toMatch(/production/);
    }
  });
  it("a wrong or partial override does not unlock production", () => {
    for (const v of ["1", "true", "yes", "I_UNDERSTAND", PRODUCTION_SEED_OVERRIDE.toLowerCase()]) {
      expect(planStartupSeeding({ NODE_ENV: "production", SEED_DEMO_PASSWORD: PW, ALLOW_PRODUCTION_DEMO_SEED: v }).run).toBe(false);
    }
  });
  it("the exact override unlocks it in production, still needing a 12+ character password", () => {
    expect(planStartupSeeding({ NODE_ENV: "production", SEED_DEMO_PASSWORD: PW, ALLOW_PRODUCTION_DEMO_SEED: PRODUCTION_SEED_OVERRIDE }).run).toBe(true);
    expect(() => planStartupSeeding({ NODE_ENV: "production", SEED_DEMO_PASSWORD: "short", ALLOW_PRODUCTION_DEMO_SEED: PRODUCTION_SEED_OVERRIDE })).toThrow(/12\+/);
  });
  it("development and test keep working", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      expect(planStartupSeeding({ NODE_ENV, SEED_DEMO_PASSWORD: PW, SEED_ADMIN_EMAIL: "a@b.test", SEED_BIG: "1" })).toEqual({ run: true, password: PW, adminEmail: "a@b.test", big: true });
    }
    expect(() => planStartupSeeding({ NODE_ENV: "development", SEED_DEMO_PASSWORD: "short" })).toThrow(/12\+/);
  });
  it("an admin email without a password creates nothing", () => {
    expect(planStartupSeeding({ NODE_ENV: "development", SEED_ADMIN_EMAIL: "a@b.test" }).run).toBe(false);
  });
});

describe("start-up seeding in production", () => {
  it("creates no company and no accounts, and never prints the password", async () => {
    const db = createPool();
    await db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log RESTART IDENTITY CASCADE; COMMIT");
    const s = fakes();
    const logs: string[] = [];
    const err = vi.spyOn(console, "error").mockImplementation((...a) => { logs.push(a.join(" ")); });
    await runStartupSeeding(db, { NODE_ENV: "production", SEED_DEMO_PASSWORD: PW, SEED_ADMIN_EMAIL: "a@b.test", SEED_BIG: "1" }, (m) => logs.push(m), s);
    err.mockRestore();
    expect(s.seedDemo).not.toHaveBeenCalled();
    expect(s.ensureAdmin).not.toHaveBeenCalled();
    expect(s.seedBig).not.toHaveBeenCalled();
    expect((await db.query("SELECT count(*)::int AS n FROM tenants")).rows[0].n).toBe(0);
    expect(logs.join("\n")).toMatch(/production deployment/);
    expect(logs.join("\n")).not.toContain(PW);
    await db.end();
  });
  it("seeds outside production, only into an empty database", async () => {
    const db = createPool();
    await db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log RESTART IDENTITY CASCADE; COMMIT");
    const s = fakes();
    await runStartupSeeding(db, { NODE_ENV: "development", SEED_DEMO_PASSWORD: PW, SEED_ADMIN_EMAIL: "a@b.test" }, () => undefined, s);
    expect(s.seedDemo).toHaveBeenCalledOnce();
    expect(s.ensureAdmin).toHaveBeenCalledWith(db, { email: "a@b.test", password: PW });
    await db.query("INSERT INTO tenants(slug, name) VALUES ('exists','Exists')");
    const s2 = fakes();
    await runStartupSeeding(db, { NODE_ENV: "development", SEED_DEMO_PASSWORD: PW }, () => undefined, s2);
    expect(s2.seedDemo).not.toHaveBeenCalled();
    await db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log RESTART IDENTITY CASCADE; COMMIT");
    await db.end();
  });
});

describe("demo floor plan generation", () => {
  it("never runs by itself in production, runs elsewhere, and needs the same exact override", () => {
    expect(shouldBuildDemoLayouts({ NODE_ENV: "production" })).toBe(false);
    expect(shouldBuildDemoLayouts({ NODE_ENV: "production", ALLOW_PRODUCTION_DEMO_SEED: "1" })).toBe(false);
    expect(shouldBuildDemoLayouts({ NODE_ENV: "production", ALLOW_PRODUCTION_DEMO_SEED: PRODUCTION_SEED_OVERRIDE })).toBe(true);
    expect(shouldBuildDemoLayouts({ NODE_ENV: "development" })).toBe(true);
    expect(shouldBuildDemoLayouts({})).toBe(true);
  });
});
