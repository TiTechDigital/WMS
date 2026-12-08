/**
 * Keeps the accounts on this device only. The list is encrypted with AES-GCM; the key is created here and stored as a non-extractable
 * CryptoKey in IndexedDB, so it cannot be read back out as text. This protects against someone copying the stored data, not against a
 * script running on the page (which the page's Content-Security-Policy keeps out).
 */
import type { Account } from "./totp";

const DB = "titech-authenticator";
const open = () => new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error ?? new Error("Storage is not available in this browser."));
});
const get = <T,>(db: IDBDatabase, k: string) => new Promise<T | undefined>((resolve, reject) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => resolve(q.result as T | undefined); q.onerror = () => reject(q.error); });
const put = (db: IDBDatabase, k: string, v: unknown) => new Promise<void>((resolve, reject) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); });

async function key(db: IDBDatabase): Promise<CryptoKey> {
  const have = await get<CryptoKey>(db, "key");
  if (have) return have;
  const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await put(db, "key", fresh);
  return fresh;
}

export async function loadAccounts(): Promise<Account[]> {
  const db = await open();
  const blob = await get<{ iv: Uint8Array; data: ArrayBuffer }>(db, "accounts");
  if (!blob) return [];
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.iv as BufferSource }, await key(db), blob.data);
  return JSON.parse(new TextDecoder().decode(plain)) as Account[];
}

export async function saveAccounts(list: Account[]): Promise<void> {
  const db = await open();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(db), new TextEncoder().encode(JSON.stringify(list)));
  await put(db, "accounts", { iv, data });
  try { await navigator.storage?.persist?.(); } catch { /* the browser decides; nothing to do */ }
}
