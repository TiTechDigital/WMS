import pg from "pg";
import type { Db } from "./db.js";

type Listener = () => void;

/**
 * Tells connected browsers that something changed for their company. Every successful write sends a Postgres NOTIFY
 * carrying only the tenant id; one dedicated connection listens and fans out to that tenant's open event streams.
 * The message holds no data: clients reload what they are allowed to see through the normal, permission-checked API.
 */
export function createHub(db: Db, connectionString: string) {
  const listeners = new Map<string, Set<Listener>>();
  let client: pg.Client | null = null;
  let closed = false;

  async function connect() {
    if (closed) return;
    const c = new pg.Client({ connectionString });
    c.on("notification", (m) => { for (const fn of listeners.get(m.payload ?? "") ?? []) fn(); });
    c.on("error", () => { /* handled by end */ });
    c.on("end", () => { if (!closed) setTimeout(() => void connect().catch(() => undefined), 2000).unref(); });
    await c.connect();
    await c.query("LISTEN wms_change");
    client = c;
  }

  return {
    start: connect,
    subscribe(tenantId: string, fn: Listener) {
      const set = listeners.get(tenantId) ?? new Set();
      set.add(fn); listeners.set(tenantId, set);
      return () => { set.delete(fn); if (!set.size) listeners.delete(tenantId); };
    },
    notify: (tenantId: string) => db.query("SELECT pg_notify('wms_change', $1)", [tenantId]).then(() => undefined, () => undefined),
    async close() { closed = true; listeners.clear(); await client?.end().catch(() => undefined); },
  };
}
export type Hub = ReturnType<typeof createHub>;
