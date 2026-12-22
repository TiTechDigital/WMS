import pg from "pg";
import type { Db } from "./db.js";

type Listener = () => void;

/**
 * Tells connected browsers that something changed for their company. Every successful write sends a Postgres NOTIFY
 * carrying only the tenant id; one dedicated connection listens and fans out to that tenant's open event streams.
 * The message holds no data: clients reload what they are allowed to see through the normal, permission-checked API.
 */
export function createHub(db: Db, connectionString: string, inUse: () => boolean = () => true) {
  const listeners = new Map<string, Set<Listener>>();
  let client: pg.Client | null = null;
  let connecting: Promise<void> | null = null;
  let closed = false, dropped = false;

  async function connect() {
    const c = new pg.Client({ connectionString });
    c.on("notification", (m) => { for (const fn of listeners.get(m.payload ?? "") ?? []) fn(); });
    c.on("error", () => { /* handled by end */ });
    c.on("end", () => {
      if (client !== c) return; // closed on purpose
      client = null; dropped = true;
      // Reconnect at once only while someone is working. Otherwise the database has probably gone to sleep: the next request reconnects.
      if (!closed && inUse()) setTimeout(() => void ensure(), 2000).unref();
    });
    await c.connect();
    await c.query("LISTEN wms_change");
    if (closed || !listeners.size) { await c.end().catch(() => undefined); return; }
    client = c;
    // Changes may have been missed while disconnected: tell everyone to reload.
    if (dropped) { dropped = false; for (const set of listeners.values()) for (const fn of set) fn(); }
  }

  /** Opens the listening connection if a browser is waiting for changes and there is none. */
  function ensure(): Promise<void> {
    if (closed || client || !listeners.size) return Promise.resolve();
    connecting ??= connect().catch(() => undefined).finally(() => { connecting = null; });
    return connecting;
  }

  const drop = async () => { const c = client; client = null; await c?.end().catch(() => undefined); };

  return {
    ensure,
    subscribe(tenantId: string, fn: Listener) {
      const set = listeners.get(tenantId) ?? new Set();
      set.add(fn); listeners.set(tenantId, set);
      void ensure();
      return () => {
        set.delete(fn); if (!set.size) listeners.delete(tenantId);
        if (!listeners.size) void drop();
      };
    },
    notify: (tenantId: string) => db.query("SELECT pg_notify('wms_change', $1)", [tenantId]).then(() => undefined, () => undefined),
    async close() { closed = true; listeners.clear(); await connecting; await drop(); },
  };
}
export type Hub = ReturnType<typeof createHub>;
