import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { catchUpSnapshots, stockAsOf, takeSnapshot, valuationAsOf } from "../src/services/reporting.js";

const ctx = useApp();
const day = (n: number) => new Date(Date.UTC(2025, 5, n, 12)).toISOString(); // 2025-06-<n> at noon UTC

/** Three stock records with a history over five days. Final totals: A 14, B 5, C 0. */
async function history() {
  const { tenantId: t, siteId: s, productId: p, locationId: l1, location2Id: l2 } = ctx.world;
  await ctx.db.query("UPDATE products SET unit_cost = 2.5 WHERE id = $1", [p]);
  const mk = async (loc: string, lot: string) => (await ctx.db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total) VALUES ($1,$2,$3,$4,$5,0) RETURNING id", [t, s, p, loc, lot])).rows[0].id as string;
  const A = await mk(l1, "A"), B = await mk(l2, "B"), C = await mk(l1, "C");
  const events: [string, string, number, string][] = [
    [A, day(1), 10, "Receipt"], [B, day(1), 5, "Receipt"], [C, day(2), 8, "Receipt"],
    [A, day(3), 6, "Receipt"], [C, day(3), -8, "Shipment"], [A, day(4), -2, "Shipment"],
  ];
  const bal = new Map<string, number>();
  await ctx.db.query("ALTER TABLE ledger DISABLE TRIGGER ledger_append_only");
  for (const [inv, at, delta, reason] of events) {
    const b = (bal.get(inv) ?? 0) + delta;
    bal.set(inv, b);
    await ctx.db.query(`INSERT INTO ledger(tenant_id, site_id, inventory_id, product_id, location_id, lot, delta, balance, reason, created_at) SELECT $1,$2,id,product_id,location_id,lot,$4,$5,$6,$3 FROM inventory WHERE id = $7`, [t, s, at, delta, b, reason, inv]);
  }
  await ctx.db.query("ALTER TABLE ledger ENABLE TRIGGER ledger_append_only");
  for (const [inv, b] of bal) await ctx.db.query("UPDATE inventory SET total = $2 WHERE id = $1", [inv, b]);
  return { A, B, C, t, s };
}
const totals = async (r: ReturnType<typeof stockAsOf>) => Object.fromEntries((await r).rows.map((x) => [x.lot, x.total]));
const at = (n: number, h = 23) => new Date(Date.UTC(2025, 5, n, h));

describe("stock as of a date", () => {
  it("rebuilds past stock from the ledger, and a snapshot gives exactly the same answer", async () => {
    const { t, s } = await history();
    const expected: [Date, Record<string, number>][] = [
      [at(1), { A: 10, B: 5 }], [at(2), { A: 10, B: 5, C: 8 }], [at(3), { A: 16, B: 5 }], [at(4), { A: 14, B: 5 }], [at(30), { A: 14, B: 5 }],
    ];
    for (const [when, want] of expected) expect(await totals(stockAsOf(ctx.db, t, s, when, { useSnapshots: false }))).toEqual(want);
    // Snapshots for days 1 and 3 only: moments after each must still agree with the plain ledger sum.
    await takeSnapshot(ctx.db, t, s, "2025-06-01");
    await takeSnapshot(ctx.db, t, s, "2025-06-03");
    for (const [when, want] of expected) {
      const r = await stockAsOf(ctx.db, t, s, when);
      expect(Object.fromEntries(r.rows.map((x) => [x.lot, x.total]))).toEqual(want);
    }
    expect((await stockAsOf(ctx.db, t, s, at(4))).snapshotDay).toBe("2025-06-03");
    expect((await stockAsOf(ctx.db, t, s, at(2, 1))).snapshotDay).toBe("2025-06-01"); // 02:00 on day 2 is after day 1 ended
  });

  it("values stock at current unit cost and reports units, positions and SKUs", async () => {
    const { t, s } = await history();
    const v = await valuationAsOf(ctx.db, t, s, at(30));
    expect(v).toMatchObject({ units: 19, value: 47.5, skus: 1, positions: 2 });
  });

  it("catches up every missing day once, and does it again without repeating", async () => {
    const { t, s } = await history();
    const now = new Date(Date.UTC(2025, 5, 6, 8)); // yesterday is the 5th
    const made = await catchUpSnapshots(ctx.db, now);
    expect(made).toBe(5); // days 1..5
    expect(await catchUpSnapshots(ctx.db, now)).toBe(0);
    const runs = (await ctx.db.query("SELECT day::text AS d, rows FROM snapshot_runs WHERE site_id = $1 ORDER BY day", [s])).rows;
    expect(runs.map((r) => r.d)).toEqual(["2025-06-01", "2025-06-02", "2025-06-03", "2025-06-04", "2025-06-05"]);
    expect(runs.map((r) => r.rows)).toEqual([2, 3, 2, 2, 2]);
    // The chain of incremental snapshots equals the plain ledger answer on every day.
    for (let d = 1; d <= 5; d++) expect(await totals(stockAsOf(ctx.db, t, s, at(d)))).toEqual(await totals(stockAsOf(ctx.db, t, s, at(d), { useSnapshots: false })));
  });

  it("retaking a day replaces it rather than doubling it", async () => {
    const { t, s } = await history();
    await takeSnapshot(ctx.db, t, s, "2025-06-03");
    await takeSnapshot(ctx.db, t, s, "2025-06-03");
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM stock_snapshots WHERE day = '2025-06-03' AND tenant_id = $1", [t])).rows[0].n).toBe(2);
  });
});

describe("report routes", () => {
  const get = async (url: string, role: "Viewer" | "Manager" = "Viewer") => ctx.app.inject({ method: "GET", url, headers: { cookie: (await login(ctx.app, ctx.world.users[role].email)).cookie } });

  it("pages stock as of a date and refuses the future", async () => {
    await history();
    const r = await get(`/sites/${ctx.world.siteId}/reports/stock-as-of?at=2025-06-03T23:00:00Z&limit=1`);
    expect(r.statusCode).toBe(200);
    expect(r.json().rows).toHaveLength(1);
    expect(r.json().nextCursor).toBeTruthy();
    const next = await get(`/sites/${ctx.world.siteId}/reports/stock-as-of?at=2025-06-03T23:00:00Z&limit=1&cursor=${r.json().nextCursor}`);
    expect(next.json().rows).toHaveLength(1);
    expect(next.json().nextCursor).toBeNull();
    expect((await get(`/sites/${ctx.world.siteId}/reports/stock-as-of?at=2999-01-01`)).statusCode).toBe(422);
  });

  it("sums movements by day, reason and product", async () => {
    await history();
    const day_ = (await get(`/sites/${ctx.world.siteId}/reports/movements?from=2025-06-01&to=2025-06-04&groupBy=day`)).json().rows;
    expect(day_).toEqual([
      { key: "2025-06-01", receipts: 15, issues: 0, net: 15, entries: 2 },
      { key: "2025-06-02", receipts: 8, issues: 0, net: 8, entries: 1 },
      { key: "2025-06-03", receipts: 6, issues: 8, net: -2, entries: 2 },
      { key: "2025-06-04", receipts: 0, issues: 2, net: -2, entries: 1 },
    ]);
    const reason = (await get(`/sites/${ctx.world.siteId}/reports/movements?from=2025-06-01&to=2025-06-04&groupBy=reason`)).json().rows;
    expect(reason.find((r: { key: string }) => r.key === "Shipment")).toMatchObject({ issues: 10, receipts: 0 });
    expect((await get(`/sites/${ctx.world.siteId}/reports/movements?from=2025-06-05&to=2025-06-01`)).statusCode).toBe(422);
  });

  it("streams the ledger as CSV for a period, escaping commas and quotes", async () => {
    const { t, s } = await history();
    await ctx.db.query("ALTER TABLE ledger DISABLE TRIGGER ledger_append_only");
    await ctx.db.query(`UPDATE ledger SET ref = 'Pallet "7", dock 2' WHERE id = (SELECT min(id) FROM ledger)`);
    await ctx.db.query("ALTER TABLE ledger ENABLE TRIGGER ledger_append_only");
    const r = await get(`/sites/${s}/reports/ledger.csv?from=2025-06-01&to=2025-06-03`);
    expect(r.headers["content-type"]).toMatch(/text\/csv/);
    const lines = r.body.trim().split("\n");
    expect(lines[0]).toBe("id,time,sku,lot,location,change,balance,reason,reference");
    expect(lines).toHaveLength(1 + 5); // events on days 1..3
    expect(lines[1]).toContain('"Pallet ""7"", dock 2"');
    void t;
  });

  it("reconcile finds a stock record the ledger does not explain, and only for those who may see billing", async () => {
    const { A } = await history();
    expect((await get("/reports/reconcile", "Viewer")).statusCode).toBe(403);
    expect((await get("/reports/reconcile", "Manager")).json()).toMatchObject({ ok: true, mismatchCount: 0 });
    await ctx.db.query("UPDATE inventory SET total = total + 1 WHERE id = $1", [A]);
    const bad = (await get("/reports/reconcile", "Manager")).json();
    expect(bad.ok).toBe(false);
    expect(bad.mismatches[0]).toMatchObject({ id: A });
  });

  it("recording today is refused, and the snapshot route fills past days", async () => {
    await history();
    const mgr = (await login(ctx.app, ctx.world.users.Manager.email)).cookie;
    const post = (payload: object) => ctx.app.inject({ method: "POST", url: "/reports/snapshots", headers: { cookie: mgr }, payload });
    expect((await post({ day: new Date().toISOString().slice(0, 10) })).statusCode).toBe(422);
    const ok = await post({ day: "2025-06-03" });
    expect(ok.json()).toMatchObject({ days: 1, rows: 2 });
  });
});
