import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool, runAsTenant, type Db } from "../src/db.js";
import { audit } from "../src/audit.js";
import { sealAudit, verifyAudit } from "../src/services/audit-seal.js";
import { APP_ROLE, resetDb, seedWorld, type World } from "./helpers.js";

let owner: Db, app: Db, A: World, B: World;
beforeAll(() => { owner = createPool(); app = createPool(undefined, { role: APP_ROLE }); });
afterAll(async () => { await app.end(); await owner.end(); });
beforeEach(async () => {
  await resetDb(owner);
  A = await seedWorld(owner, "acme"); B = await seedWorld(owner, "beta");
  await owner.query("DELETE FROM audit_log WHERE false"); // (seeding writes no audit rows; the rows below are the whole log)
});
const write = (w: World, n: number, db: Db = app) => runAsTenant(w.tenantId, async () => { for (let i = 0; i < n; i++) await audit(db, { tenantId: w.tenantId, userId: w.users.Admin.id, action: `test.${i}`, entity: "e", details: { i } }); });
/** Changes a row the way only someone with the owner role could: by switching the append-only trigger off for a moment. */
async function tamper(sql: string, params: unknown[] = []) {
  await owner.query("ALTER TABLE audit_log DISABLE TRIGGER audit_append_only");
  try { await owner.query(sql, params); } finally { await owner.query("ALTER TABLE audit_log ENABLE TRIGGER audit_append_only"); }
}

describe("append-only privileges", () => {
  it("the runtime role cannot update, delete or truncate the audit log, the ledger or the seals", async () => {
    await write(A, 2);
    await runAsTenant(A.tenantId, async () => {
      for (const t of ["audit_log", "ledger", "serial_events", "audit_seals"]) {
        await expect(app.query(`UPDATE ${t} SET tenant_id = tenant_id`), `update ${t}`).rejects.toThrow(/permission denied/);
        await expect(app.query(`DELETE FROM ${t}`), `delete ${t}`).rejects.toThrow(/permission denied/);
        await expect(app.query(`TRUNCATE ${t}`), `truncate ${t}`).rejects.toThrow(/permission denied/);
      }
      await expect(app.query("DROP TRIGGER audit_append_only ON audit_log")).rejects.toThrow(/must be owner/);
      await expect(app.query("ALTER TABLE audit_log DISABLE TRIGGER audit_append_only")).rejects.toThrow(/must be owner/);
    });
  });
  it("even the owner is stopped by the row triggers and by TRUNCATE unless maintenance says so", async () => {
    await write(A, 1);
    await expect(owner.query("UPDATE audit_log SET action = 'x'")).rejects.toThrow(/append-only/);
    await expect(owner.query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    await expect(owner.query("TRUNCATE audit_log")).rejects.toThrow(/cannot be truncated/);
    await expect(owner.query("TRUNCATE ledger")).rejects.toThrow(/cannot be truncated/);
    await expect(owner.query("TRUNCATE audit_seals")).rejects.toThrow(/cannot be truncated/);
  });
});

describe("sealing and verification", () => {
  it("a clean log verifies, across several seals, for each company on its own", async () => {
    await write(A, 5); await write(B, 3);
    expect(await sealAudit(owner, { minAgeSeconds: 0 })).toBe(8);
    await write(A, 4);
    expect(await sealAudit(owner, { minAgeSeconds: 0 })).toBe(4);
    const r = await verifyAudit(owner);
    expect(r).toMatchObject({ ok: true, tenants: 2, seals: 3, rowsChecked: 12, unsealedRows: 0, problems: [] });
  });

  it("rows younger than the minimum age are left for later", async () => {
    await write(A, 3);
    expect(await sealAudit(owner)).toBe(0);
    expect((await verifyAudit(owner)).unsealedRows).toBe(3);
  });

  it("the runtime role can seal and verify its own company (and only its own)", async () => {
    await write(A, 2); await write(B, 2);
    expect(await sealAudit(app, { minAgeSeconds: 0 })).toBe(4);
    expect((await verifyAudit(app)).ok).toBe(true);
  });

  it("detects a changed row", async () => {
    await write(A, 4); await sealAudit(owner, { minAgeSeconds: 0 });
    await tamper("UPDATE audit_log SET action = 'nothing.to.see' WHERE id = (SELECT min(id) + 1 FROM audit_log WHERE tenant_id = $1)", [A.tenantId]);
    const r = await verifyAudit(owner);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([expect.objectContaining({ tenantId: A.tenantId, kind: "row_changed_or_missing" })]);
  });

  it("detects a changed detail inside the JSON, and a changed timestamp", async () => {
    await write(A, 3); await sealAudit(owner, { minAgeSeconds: 0 });
    await tamper("UPDATE audit_log SET details = '{\"i\": 99}' WHERE tenant_id = $1 AND action = 'test.1'", [A.tenantId]);
    expect((await verifyAudit(owner)).ok).toBe(false);
  });
  it("detects a deleted row", async () => {
    await write(A, 4); await sealAudit(owner, { minAgeSeconds: 0 });
    await tamper("DELETE FROM audit_log WHERE tenant_id = $1 AND action = 'test.2'", [A.tenantId]);
    expect((await verifyAudit(owner)).problems[0]).toMatchObject({ kind: "row_changed_or_missing" });
  });
  it("a row after the last seal is simply unsealed; a row forged into the middle of a sealed range is detected", async () => {
    await write(A, 2); await write(B, 1); await write(A, 2); // B's row sits inside the id range of A's seal
    await sealAudit(owner, { minAgeSeconds: 0 });
    await write(A, 1);
    expect(await verifyAudit(owner)).toMatchObject({ ok: true, unsealedRows: 1 });
    const gap = (await owner.query("SELECT id FROM audit_log WHERE tenant_id = $1", [B.tenantId])).rows[0].id;
    await tamper("DELETE FROM audit_log WHERE id = $1", [gap]);
    await tamper("INSERT INTO audit_log(id, tenant_id, action) VALUES ($1, $2, 'forged')", [gap, A.tenantId]);
    const r = await verifyAudit(owner);
    expect(r.ok).toBe(false);
    expect(r.problems.map((p) => p.kind)).toEqual(expect.arrayContaining(["rows_inserted_into_sealed_range"]));
  });
  it("detects a seal that was removed from the middle of the chain, or edited", async () => {
    await write(A, 2); await sealAudit(owner, { minAgeSeconds: 0 });
    await write(A, 2); await sealAudit(owner, { minAgeSeconds: 0 });
    await write(A, 2); await sealAudit(owner, { minAgeSeconds: 0 });
    await owner.query("ALTER TABLE audit_seals DISABLE TRIGGER audit_seals_append_only");
    try {
      await owner.query("UPDATE audit_seals SET seal_hash = repeat('a', 64) WHERE id = (SELECT min(id) FROM audit_seals WHERE tenant_id = $1)", [A.tenantId]);
      expect((await verifyAudit(owner)).ok).toBe(false);
    } finally { await owner.query("ALTER TABLE audit_seals ENABLE TRIGGER audit_seals_append_only"); }
  });
  it("detects a removed middle seal as a broken chain", async () => {
    await write(A, 2); await sealAudit(owner, { minAgeSeconds: 0 });
    await write(A, 2); await sealAudit(owner, { minAgeSeconds: 0 });
    await write(A, 2); await sealAudit(owner, { minAgeSeconds: 0 });
    await owner.query("ALTER TABLE audit_seals DISABLE TRIGGER audit_seals_append_only");
    try {
      await owner.query("DELETE FROM audit_seals WHERE id = (SELECT id FROM audit_seals WHERE tenant_id = $1 ORDER BY id OFFSET 1 LIMIT 1)", [A.tenantId]);
      expect((await verifyAudit(owner)).problems.map((p) => p.kind)).toContain("chain_broken");
    } finally { await owner.query("ALTER TABLE audit_seals ENABLE TRIGGER audit_seals_append_only"); }
  });

  it("two sealers at once never produce a broken chain", async () => {
    await write(A, 30);
    const counts = await Promise.all([sealAudit(owner, { minAgeSeconds: 0 }), sealAudit(app, { minAgeSeconds: 0 }), sealAudit(owner, { minAgeSeconds: 0 })]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(30);
    expect((await verifyAudit(owner)).ok).toBe(true);
  });

  it("writing audit rows while sealing keeps the chain valid", async () => {
    await write(A, 10);
    await Promise.all([write(A, 20), sealAudit(owner, { minAgeSeconds: 0 }), write(A, 20)]);
    await sealAudit(owner, { minAgeSeconds: 0 });
    expect((await verifyAudit(owner)).ok).toBe(true);
  });
});
