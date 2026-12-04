import { afterAll, beforeAll, expect, it } from "vitest";
import { createPool } from "../src/db.js";
import { seedDemo } from "../src/seed.js";
import { ledgerMismatches } from "../src/services/ledger.js";
import { resetDb } from "./helpers.js";

const db = createPool();
beforeAll(() => resetDb(db));
afterAll(() => db.end());

it("seeds the demo dataset with a complete, consistent ledger", async () => {
  const r = await seedDemo(db, { password: "demo-password-123" });
  expect(r.products).toBeGreaterThan(10);
  expect(r.stockRows).toBeGreaterThan(50);
  expect(await ledgerMismatches(db, r.tenantId)).toEqual([]);
  const n = (await db.query("SELECT count(*)::int AS n FROM ledger WHERE tenant_id = $1", [r.tenantId])).rows[0].n;
  expect(n).toBe(r.stockRows);
}, 60000);
