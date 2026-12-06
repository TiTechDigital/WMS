import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useApp } from "./helpers.js";
import { sealAudit } from "../src/services/audit-seal.js";
import { audit } from "../src/audit.js";

const ctx = useApp();
const SCRIPT = join(__dirname, "..", "scripts", "audit-anchor.sh");
const run = (dir: string) => spawnSync("bash", [SCRIPT, dir], { env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL! }, encoding: "utf8" });
const have = (() => { try { execFileSync("jq", ["--version"]); execFileSync("psql", ["--version"]); return true; } catch { return false; } })();

async function seed(n: number) {
  for (let i = 0; i < n; i++) await audit(ctx.db, { tenantId: ctx.world.tenantId, userId: ctx.world.users.Admin.id, action: `test.event${i}` });
  await sealAudit(ctx.db, { minAgeSeconds: 0 });
}

describe.skipIf(!have)("audit anchor", () => {
  it("records the head, accepts a history that only grew, and flags a removed newest seal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "anchor-"));
    await seed(3);
    let r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    const first = JSON.parse(readFileSync(join(dir, "current.json"), "utf8"));
    expect(first.heads).toHaveLength(1);

    // Day 2: more history. The old anchor must still hold.
    copyFileSync(join(dir, "current.json"), join(dir, "previous.json"));
    await seed(2);
    r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    const second = JSON.parse(readFileSync(join(dir, "current.json"), "utf8"));
    expect(second.heads[0].seal).toBeGreaterThan(first.heads[0].seal);

    // Someone with full access removes the newest seal (the trigger needs the owner to switch it off first).
    copyFileSync(join(dir, "current.json"), join(dir, "previous.json"));
    await ctx.db.query("BEGIN; ALTER TABLE audit_seals DISABLE TRIGGER audit_seals_append_only; DELETE FROM audit_seals WHERE id = (SELECT max(id) FROM audit_seals); ALTER TABLE audit_seals ENABLE TRIGGER audit_seals_append_only; COMMIT");
    r = run(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("MISMATCH");
  });

  it("is fine with no earlier anchor and with no seals at all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "anchor-"));
    writeFileSync(join(dir, "previous.json"), "");
    const r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "current.json"), "utf8")).heads).toEqual([]);
  });
});
