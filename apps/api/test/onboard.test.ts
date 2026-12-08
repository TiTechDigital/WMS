import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createPool, type Db } from "../src/db.js";
import { onboardTenant } from "../src/onboard.js";
import { resetDb } from "./helpers.js";

describe("tenant onboarding", () => {
  let db: Db;
  beforeAll(async () => { db = createPool(); await resetDb(db); });
  afterAll(async () => { await db.end(); });
  const base = { slug: "newco", name: "New Co", siteCode: "MAIN", siteName: "Main", adminEmail: "Boss@NewCo.test", password: "a-long-password-1", bins: 5 };

  it("creates company, warehouse, locations and an admin who can reach the site", async () => {
    const r = await onboardTenant(db, base);
    expect(r.locations).toBe(7);
    const u = (await db.query("SELECT email, role FROM users WHERE id=$1", [r.userId])).rows[0];
    expect(u).toEqual({ email: "boss@newco.test", role: "Admin" });
    expect((await db.query("SELECT 1 FROM user_sites WHERE user_id=$1 AND site_id=$2", [r.userId, r.siteId])).rowCount).toBe(1);
  });
  it("refuses an existing company and weak input", async () => {
    await expect(onboardTenant(db, base)).rejects.toThrow(/already exists/);
    await expect(onboardTenant(db, { ...base, slug: "Bad Slug" })).rejects.toThrow(/slug/);
    await expect(onboardTenant(db, { ...base, slug: "other", password: "short" })).rejects.toThrow(/password/);
  });
});
