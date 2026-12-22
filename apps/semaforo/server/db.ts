import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Settings } from "../src/engine.ts";
import type { ErpOrder } from "../src/prepare.ts";
import { cleanSettings } from "../src/settings.ts";

/** One company, one file. No database server to run, and a copy of the file is a complete backup. */
const MIGRATIONS = [
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
   CREATE TABLE orders (id TEXT PRIMARY KEY, customer TEXT NOT NULL, date TEXT NOT NULL, seen INTEGER NOT NULL, body TEXT NOT NULL) STRICT;
   CREATE INDEX orders_date ON orders (date);
   CREATE INDEX orders_customer ON orders (customer, date);
   CREATE TABLE sessions (hash TEXT PRIMARY KEY, name TEXT NOT NULL, expires INTEGER NOT NULL) STRICT;
   CREATE TABLE links (hash TEXT PRIMARY KEY, name TEXT NOT NULL, expires INTEGER NOT NULL) STRICT;`,
  // An order as it was before anybody corrected it; once it is confirmed only the two results stay.
  `CREATE TABLE decisions (ref TEXT PRIMARY KEY, written INTEGER NOT NULL, settled INTEGER NOT NULL, first TEXT, accepted TEXT, before_cents INTEGER, after_cents INTEGER) STRICT;
   CREATE INDEX decisions_accepted ON decisions (accepted);`,
];

const STILL_WRITING = 15 * 60_000;

export type Store = ReturnType<typeof openStore>;
export function openStore(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  const all = <T>(f: () => T): T => { db.exec("BEGIN IMMEDIATE"); try { const r = f(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  for (let v = version; v < MIGRATIONS.length; v++) all(() => { db.exec(MIGRATIONS[v]!); db.exec(`PRAGMA user_version=${v + 1}`); });

  const q = {
    get: db.prepare("SELECT value FROM meta WHERE key=?"), set: db.prepare("INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"),
    put: db.prepare("INSERT INTO orders VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET customer=excluded.customer,date=excluded.date,seen=excluded.seen,body=excluded.body"),
    drop: db.prepare("DELETE FROM orders WHERE id=?"), unseen: db.prepare("DELETE FROM orders WHERE seen<>?"), old: db.prepare("DELETE FROM orders WHERE date<?"),
    since: db.prepare("SELECT body FROM orders WHERE date>=? ORDER BY date, id"), of: db.prepare("SELECT body FROM orders WHERE customer=? AND date>=? ORDER BY date, id"), count: db.prepare("SELECT count(*) n FROM orders"),
    decision: db.prepare("SELECT written, settled, first FROM decisions WHERE ref=?"),
    decide: db.prepare("INSERT INTO decisions (ref, written, settled, first) VALUES (?,?,?,?) ON CONFLICT(ref) DO UPDATE SET settled=excluded.settled, first=excluded.first"),
    accept: db.prepare("UPDATE decisions SET accepted=?, before_cents=?, after_cents=?, first=NULL WHERE ref=?"), forget: db.prepare("DELETE FROM decisions WHERE ref=?"), unjudged: db.prepare("DELETE FROM decisions WHERE ref=? AND accepted IS NULL"),
    oldDecisions: db.prepare("DELETE FROM decisions WHERE written<?"),
    avoided: db.prepare("SELECT substr(accepted,1,7) month, count(*) orders, sum(min(after_cents,0)-before_cents) cents FROM decisions WHERE before_cents<0 AND after_cents>before_cents GROUP BY 1 ORDER BY 1"),
  };
  const meta = {
    get<T>(key: string): T | null { const r = q.get.get(key) as { value: string } | undefined; return r ? (JSON.parse(r.value) as T) : null; },
    set(key: string, value: unknown) { q.set.run(key, JSON.stringify(value)); },
  };
  const bodies = (rows: unknown[]) => (rows as { body: string }[]).map((r) => JSON.parse(r.body) as ErpOrder);

  return {
    meta, transaction: all, close: () => db.close(), db,
    settings: (): Settings => cleanSettings(meta.get("settings")),
    saveSettings(s: unknown): Settings { const clean = cleanSettings(s); meta.set("settings", clean); return clean; },
    /** Saves one page of orders. `run` marks everything that belongs to the same full copy. */
    saveOrders(orders: ErpOrder[], removed: string[], run: number): void {
      all(() => { for (const id of removed) q.drop.run(id); for (const o of orders) q.put.run(o.id, o.customer, o.date, run, JSON.stringify(o)); });
    },
    /** After a full copy, whatever was not in it no longer exists in the ERP. */
    dropUnseen: (run: number) => Number(q.unseen.run(run).changes),
    dropBefore: (date: string) => { q.oldDecisions.run(Date.parse(date)); return Number(q.old.run(date).changes); },
    orders: (from = "") => bodies(q.since.all(from)),
    ordersOf: (customer: string, from = "") => bodies(q.of.all(customer, from)),
    count: () => (q.count.get() as { n: number }).n,
    /**
     * Remembers an order that is still being written. For its first quarter of an hour each version replaces the one before: a half-written
     * order always looks like a loss. After that, or as soon as somebody was asked "accept it anyway?" and said no (`asked`), the version
     * stays, and is what a later correction is compared with. An order made from a quotation goes on from the quotation.
     */
    written<T>(ref: string, from: string[], order: T, asked: boolean, now: number): void {
      type Row = { written: number; settled: number; first: string | null } | undefined;
      const settled = (r: Row) => !!r?.first && (!!r.settled || now - r.written >= STILL_WRITING);
      all(() => {
        const row = q.decision.get(ref) as Row;
        if (row) { if (row.first && !settled(row)) q.decide.run(ref, row.written, +asked, JSON.stringify(order)); return; }
        const source = from.find((f) => settled(q.decision.get(f) as Row));
        q.decide.run(ref, now, source || asked ? 1 : 0, source ? (q.decision.get(source) as { first: string }).first : JSON.stringify(order));
        if (source) q.forget.run(source);
      });
    },
    /** The version to compare with, or null when the order was simply written and confirmed. */
    firstVersion<T>(ref: string, now: number): T | null {
      const r = q.decision.get(ref) as { written: number; settled: number; first: string | null } | undefined;
      return r?.first && (r.settled || now - r.written >= STILL_WRITING) ? (JSON.parse(r.first) as T) : null;
    },
    accepted: (ref: string, date: string, before: number, after: number): void => { q.accept.run(date, before, after, ref); },
    forget: (ref: string): void => { q.forget.run(ref); },
    /** Confirmed without anything to compare it with. A result already written stays: the ERP may send the same news twice. */
    nothingToCompare: (ref: string): void => { q.unjudged.run(ref); },
    /** Losses avoided, month by month: from the loss up to zero, never the profit that came on top. */
    avoided: () => q.avoided.all().map((r) => ({ ...r })) as unknown as { month: string; orders: number; cents: number }[],
  };
}
