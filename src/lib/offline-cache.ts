import type { SessionUser } from "@/lib/session";

/**
 * A copy of what the server last sent, kept in the browser's IndexedDB, so a handheld that is restarted away from Wi-Fi still has
 * its products, locations and stock to look at and work from. It is replaced on every load, and removed when the person signs out.
 */
export interface Snapshot {
  v: 1;
  savedAt: string;
  user: SessionUser;
  warehouseId: string;
  /** What the store was given. IndexedDB stores objects and Maps as they are. */
  payload: unknown;
  /** The ids the screens use to talk to the server (site, locations, orders, ...). */
  maps: Record<string, Map<string, unknown>>;
}

const DB = "stokka-offline", STORE = "snapshot", KEY = "current";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no indexedDB"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const run = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => { const req = f(db.transaction(STORE, mode).objectStore(STORE)); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  } finally { db.close(); }
};

export const saveSnapshot = (s: Snapshot): Promise<boolean> => run("readwrite", (st) => st.put(s, KEY)).then(() => true, () => false);
export const readSnapshot = (): Promise<Snapshot | null> => run<Snapshot | undefined>("readonly", (st) => st.get(KEY)).then((s) => (s && s.v === 1 ? s : null), () => null);
export const clearSnapshot = (): Promise<boolean> => run("readwrite", (st) => st.delete(KEY)).then(() => true, () => false);

/** Copies the id maps so later changes to the live ones cannot alter what was saved. */
export const copyMaps = (m: Record<string, Map<string, unknown>>): Snapshot["maps"] => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, new Map(v)]));
/** Puts saved ids into the live maps, replacing what they held. */
export function restoreMaps(live: Record<string, unknown>, saved: Snapshot["maps"]) {
  for (const [k, v] of Object.entries(saved)) { const t = live[k]; if (t instanceof Map) { t.clear(); for (const [a, b] of v) t.set(a, b); } }
}
