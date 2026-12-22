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
];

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
    dropBefore: (date: string) => Number(q.old.run(date).changes),
    orders: (from = "") => bodies(q.since.all(from)),
    ordersOf: (customer: string, from = "") => bodies(q.of.all(customer, from)),
    count: () => (q.count.get() as { n: number }).n,
  };
}
