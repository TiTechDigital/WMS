"use client";

import * as React from "react";

/**
 * Writes made while the network is down. Only calls that are safe to repeat are queued: they carry an idempotency key, or set an
 * absolute value (a counted quantity, a picked quantity, a task status). When the connection returns they are sent in order.
 */
export interface QueuedCall { id: string; method: string; path: string; body?: unknown; at: number; locale: string; failed?: string; /** The tenant and account that created the change. A queued change is only ever sent by that same person. */ by?: string }

const KEY = "wms.offlineQueue";
/** Calls that set an absolute value (a counted quantity, a picked quantity, a task status): sending one twice does the same as sending it once. */
const ABSOLUTE: RegExp[] = [
  /^\/sites\/[^/]+\/pick-tasks\/[^/]+\/(confirm|status)$/,
  /^\/sites\/[^/]+\/counts\/[^/]+\/(record|start)$/,
];
/** Calls that do something once each time: they carry a key, and the server answers a repeat with the first answer. */
const KEYED: RegExp[] = [
  /^\/sites\/[^/]+\/(transfers|orders|inbound|adjustments|rma|stock\/movements|lpns\/generate|lpns\/merge)$/,
  /^\/sites\/[^/]+\/inbound\/[^/]+\/receive$/,
  /^\/sites\/[^/]+\/rma\/[^/]+\/receive$/,
  /^\/sites\/[^/]+\/kits\/[^/]+\/build$/,
  /^\/site-transfers\/[^/]+\/(ship|receive)$/,
  /^\/sites\/[^/]+\/lpns\/[^/]+\/(move|split)$/,
];
export const isQueueable = (method: string, path: string, body: unknown) => {
  if (method !== "POST") return false;
  const p = path.split("?")[0];
  if (ABSOLUTE.some((r) => r.test(p))) return true;
  return KEYED.some((r) => r.test(p)) && typeof (body as { idempotencyKey?: string } | undefined)?.idempotencyKey === "string";
};

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function readQueue(): QueuedCall[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as QueuedCall[]; } catch { return []; }
}
/** Returns false when the browser would not keep it (storage full or blocked): the caller must then say so instead of claiming it was saved. */
function write(q: QueuedCall[]): boolean {
  let ok = true;
  try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { ok = false; }
  emit();
  return ok;
}
/** Asks the browser not to evict this device's saved work under storage pressure. Safe to call often. */
export async function keepStorage(): Promise<boolean> {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}
/** The person signed in on this device. Set by the auth store; queued changes are tagged with it and replayed only for them. */
let owner: string | null = null;
export const setQueueOwner = (who: string | null) => { owner = who; emit(); };
const DAY = 24 * 3600_000;
/**
 * Called when someone signs out or in on a shared handheld. Other accounts' changes expire after a day.
 * Failures stay visible to their author until discarded or expired.
 */
export function cleanQueue(now = Date.now()) {
  const q = readQueue().filter((c) => !(c.by !== owner && now - c.at > DAY));
  if (q.length !== readQueue().length) write(q);
}
export function enqueue(c: Omit<QueuedCall, "id" | "at" | "by">) {
  if (!owner) return false;
  const before = readQueue();
  const ok = write([...before, { ...c, by: owner, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() }]);
  if (!ok) { try { localStorage.setItem(KEY, JSON.stringify(before)); } catch { /* nothing more to do */ } emit(); }
  return ok;
}
export function discard(id: string) { write(readQueue().filter((c) => c.id !== id)); }
/** Puts a refused change back in line to be sent again (after the cause was fixed, e.g. the stock arrived). */
export function retry(id: string) { write(readQueue().map((c) => (c.id === id ? { ...c, failed: undefined } : c))); }
/** The changes that belong to the person signed in now. */
export const mine = (): QueuedCall[] => readQueue().filter((c) => owner && c.by === owner);
export const queueOwner = () => owner;

export const looksOffline = (e: unknown) => typeof navigator !== "undefined" && (navigator.onLine === false || e instanceof TypeError);

let flushing = false;
/** Sends the queued calls in order. A call the server refuses is kept, marked as failed, so nobody loses it silently. Returns how many went through. */
export let lastFlushStopped: number | null = null;
export async function flushQueue(send: (c: QueuedCall) => Promise<{ ok: boolean; status: number; message?: string }>): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  lastFlushStopped = null;
  let done = 0;
  try {
    for (const c of readQueue()) {
      if (c.failed) continue;
      if (!owner || c.by !== owner) continue; // someone else's change: never sent under this sign-in
      let r;
      try { r = await send(c); } catch { break; } // still offline: try again later
      if (r.ok) { write(readQueue().filter((x) => x.id !== c.id)); done++; }
      else if (r.status >= 500 || r.status === 429 || r.status === 401) { lastFlushStopped = r.status; break; }
      else write(readQueue().map((x) => (x.id === c.id ? { ...x, failed: r.message ?? `Error ${r.status}` } : x)));
    }
  } finally { flushing = false; }
  return done;
}

export function useQueue(): QueuedCall[] {
  const [q, setQ] = React.useState<QueuedCall[]>([]);
  React.useEffect(() => {
    const upd = () => setQ(readQueue().filter((c) => owner && c.by === owner));
    upd(); listeners.add(upd);
    window.addEventListener("storage", upd);
    return () => { listeners.delete(upd); window.removeEventListener("storage", upd); };
  }, []);
  return q;
}

export function useOnline(): boolean {
  const [on, setOn] = React.useState(true);
  React.useEffect(() => {
    const u = () => setOn(navigator.onLine);
    u();
    window.addEventListener("online", u); window.addEventListener("offline", u);
    return () => { window.removeEventListener("online", u); window.removeEventListener("offline", u); };
  }, []);
  return on;
}
