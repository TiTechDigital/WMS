import type { SessionUser } from "@/lib/session";

/**
 * A copy of the account's last server response, kept in IndexedDB for use after the account has been verified.
 * It is replaced on every load and removed on sign-out.
 */
export interface Snapshot {
  v: 2;
  savedAt: string;
  user: SessionUser & { accountKey: string };
  warehouseId: string;
  /** What the store was given. IndexedDB stores objects and Maps as they are. */
  payload: unknown;
  /** The ids the screens use to talk to the server (site, locations, orders, ...). */
  maps: Record<string, Map<string, unknown>>;
}

const DB = "stokka-offline", STORE = "snapshot";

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

export const saveSnapshot = (s: Snapshot): Promise<boolean> => run("readwrite", (st) => {
  st.clear(); // keep only the latest account's snapshot on the device
  return st.put(s, s.user.accountKey);
}).then(() => true, () => false);
export const readSnapshot = (accountKey: string): Promise<Snapshot | null> =>
  run<Snapshot | undefined>("readonly", (st) => st.get(accountKey)).then((s) => (s && s.v === 2 ? s : null), () => null);
/** The copy this device holds, whoever's it is (only one account is ever kept). Used to reopen the handheld without a connection. */
export const readAnySnapshot = (): Promise<Snapshot | null> =>
  run<Snapshot[]>("readonly", (st) => st.getAll() as IDBRequest<Snapshot[]>).then((all) => all.find((s) => s && s.v === 2) ?? null, () => null);
export const clearSnapshot = (): Promise<boolean> => run("readwrite", (st) => st.clear()).then(() => true, () => false);

/** Copies the id maps so later changes to the live ones cannot alter what was saved. */
export const copyMaps = (m: Record<string, Map<string, unknown>>): Snapshot["maps"] => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, new Map(v)]));
/** Puts saved ids into the live maps, replacing what they held. */
export function restoreMaps(live: Record<string, unknown>, saved: Snapshot["maps"]) {
  for (const [k, v] of Object.entries(saved)) { const t = live[k]; if (t instanceof Map) { t.clear(); for (const [a, b] of v) t.set(a, b); } }
}
