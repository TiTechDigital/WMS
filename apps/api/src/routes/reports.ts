import type { FastifyInstance } from "fastify";
import { csvCell } from "@/lib/csv-safe";
import { Readable } from "node:stream";
import { z } from "zod";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError } from "../errors.js";
import { ledgerMismatches } from "../services/ledger.js";
import { catchUpSnapshots, isDay, stockAsOf, takeSnapshot, valuationAsOf } from "../services/reporting.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
/** A date (end of that UTC day is not implied: midnight at its start) or a full timestamp. */
const When = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Not a date").transform((s) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s));
const csv = csvCell; // formula-safe: a lot or reference like "=cmd|..." must not run when the export is opened in a spreadsheet

export function reportRoutes(app: FastifyInstance, db: Db) {
  /** Stock as it stood at a past moment. `at` is a date (start of that day, UTC) or a timestamp. */
  app.get("/sites/:siteId/reports/stock-as-of", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ at: When, limit: z.coerce.number().int().min(1).max(1000).default(200), cursor: Id.optional(), q: z.string().trim().max(60).optional() }).parse(req.query);
    if (q.at.getTime() > Date.now()) throw new HttpError(422, "future_date", "Choose a moment that has already passed.");
    return stockAsOf(db, u.tenantId, siteId, q.at, { limit: q.limit, cursor: q.cursor, q: q.q });
  });

  app.get("/sites/:siteId/reports/valuation", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ at: When.optional() }).parse(req.query);
    const at = q.at ?? new Date();
    return { at: at.toISOString(), ...(await valuationAsOf(db, u.tenantId, siteId, at)), note: "Valued at each product's current unit cost." };
  });

  /** Receipts, issues and net movement per day, reason or product between two dates (end day included). */
  app.get("/sites/:siteId/reports/movements", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ from: z.string().refine(isDay), to: z.string().refine(isDay), groupBy: z.enum(["day", "reason", "product"]).default("day"), limit: z.coerce.number().int().min(1).max(1000).default(500) }).parse(req.query);
    if (q.to < q.from) throw new HttpError(422, "invalid_period", "The end date must not be before the start.");
    const key = q.groupBy === "day" ? "to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')" : q.groupBy === "reason" ? "l.reason" : "p.sku";
    const { rows } = await db.query(
      `SELECT ${key} AS key, coalesce(sum(l.delta) FILTER (WHERE l.delta > 0), 0)::int AS receipts, coalesce(-sum(l.delta) FILTER (WHERE l.delta < 0), 0)::int AS issues, sum(l.delta)::int AS net, count(*)::int AS entries
         FROM ledger l JOIN products p ON p.id = l.product_id
        WHERE l.tenant_id = $1 AND l.site_id = $2 AND l.created_at >= $3::date AND l.created_at < ($4::date + 1)
        GROUP BY 1 ORDER BY ${q.groupBy === "product" ? "entries DESC, 1" : "1"} LIMIT ${q.limit}`, [u.tenantId, siteId, q.from, q.to]);
    return { groupBy: q.groupBy, rows };
  });

  /** The ledger as a CSV file, streamed in pages so a year of movements does not sit in memory. */
  app.get("/sites/:siteId/reports/ledger.csv", async (req, reply) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const q = z.object({ from: z.string().refine(isDay), to: z.string().refine(isDay), reason: z.string().trim().max(60).optional(), productId: Id.optional() }).parse(req.query);
    if (q.to < q.from) throw new HttpError(422, "invalid_period", "The end date must not be before the start.");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "report.exported", entity: "ledger", details: { from: q.from, to: q.to } });
    async function* rows() {
      yield "id,time,sku,lot,location,change,balance,reason,reference\n";
      let after = 0;
      for (;;) {
        const { rows: page } = await db.query(
          `SELECT l.id, l.created_at, p.sku, l.lot, loc.code AS location, l.delta, l.balance, l.reason, l.ref
             FROM ledger l JOIN products p ON p.id = l.product_id JOIN locations loc ON loc.id = l.location_id
            WHERE l.tenant_id = $1 AND l.site_id = $2 AND l.id > $3 AND l.created_at >= $4::date AND l.created_at < ($5::date + 1)
              AND ($6::text IS NULL OR l.reason = $6) AND ($7::uuid IS NULL OR l.product_id = $7)
            ORDER BY l.id LIMIT 2000`, [u.tenantId, siteId, after, q.from, q.to, q.reason ?? null, q.productId ?? null]);
        if (!page.length) return;
        yield page.map((r) => [r.id, new Date(r.created_at).toISOString(), r.sku, r.lot, r.location, r.delta, r.balance, r.reason, r.ref].map(csv).join(",")).join("\n") + "\n";
        after = page[page.length - 1].id as number;
      }
    }
    return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="ledger-${q.from}-to-${q.to}.csv"`).send(Readable.from(rows()));
  });

  /** Does the ledger explain every stock record? Reports each record whose total differs from the sum of its ledger entries. */
  app.get("/reports/reconcile", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const bad = await ledgerMismatches(db, u.tenantId);
    const last = (await db.query("SELECT max(day)::text AS d, count(*)::int AS n FROM snapshot_runs WHERE tenant_id = $1", [u.tenantId])).rows[0];
    return { ok: bad.length === 0, mismatches: bad.slice(0, 100), mismatchCount: bad.length, snapshots: { latestDay: last.d, days: last.n } };
  });

  /** Take end-of-day snapshots: the given day, or every missing day up to yesterday. */
  app.post("/reports/snapshots", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const b = z.object({ day: z.string().refine(isDay).optional() }).parse(req.body ?? {});
    if (b.day) {
      if (b.day >= new Date().toISOString().slice(0, 10)) throw new HttpError(422, "day_not_over", "A day can be recorded only after it has ended (UTC).");
      const sites = (await db.query("SELECT id FROM sites WHERE tenant_id = $1", [u.tenantId])).rows as { id: string }[];
      let rows = 0;
      for (const s of sites) rows += await takeSnapshot(db, u.tenantId, s.id, b.day);
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "report.snapshot", entity: b.day, details: { rows } });
      return { days: 1, rows };
    }
    const days = await catchUpSnapshots(db);
    return { days };
  });
}
