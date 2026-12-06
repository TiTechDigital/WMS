"use client";

import * as React from "react";

/**
 * Writes made while the network is down. Only calls that are safe to repeat are queued: they carry an idempotency key, or set an
 * absolute value (a counted quantity, a picked quantity, a task status). When the connection returns they are sent in order.
 */
export interface QueuedCall { id: string; method: string; path: string; body?: unknown; at: number; locale: string; failed?: string; /** The tenant and account that created the change. A queued change is only ever sent by that same person. */ by?: string }

const KEY = "wms.offlineQueue";
const SAFE: RegExp[] = [
  /^\/sites\/[^/]+\/pick-tasks\/[^/]+\/(confirm|status)$/,
  /^\/sites\/[^/]+\/counts\/[^/]+\/(record|start)$/,
  /^\/sites\/[^/]+\/transfers$/,
  /^\/sites\/[^/]+\/stock\/movements$/,
  /^\/sites\/[^/]+\/inbound\/[^/]+\/receive$/,
];
export const isQueueable = (method: string, path: string, body: unknown) =>
  method === "POST" && SAFE.some((r) => r.test(path.split("?")[0])) && (path.includes("/transfers") || path.includes("/stock/movements") || path.includes("/receive") ? typeof (body as { idempotencyKey?: string } | undefined)?.idempotencyKey === "string" : true);

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function readQueue(): QueuedCall[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as QueuedCall[]; } catch { return []; }
}
function write(q: QueuedCall[]) {
  try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage full or blocked */ }
  emit();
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
  write([...readQueue(), { ...c, by: owner, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() }]);
  return true;
}
export function discard(id: string) { write(readQueue().filter((c) => c.id !== id)); }

export const looksOffline = (e: unknown) => typeof navigator !== "undefined" && (navigator.onLine === false || e instanceof TypeError);

let flushing = false;
/** Sends the queued calls in order. A call the server refuses is kept, marked as failed, so nobody loses it silently. Returns how many went through. */
export async function flushQueue(send: (c: QueuedCall) => Promise<{ ok: boolean; status: number; message?: string }>): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let done = 0;
  try {
    for (const c of readQueue()) {
      if (c.failed) continue;
      if (!owner || c.by !== owner) continue; // someone else's change: never sent under this sign-in
      let r;
      try { r = await send(c); } catch { break; } // still offline: try again later
      if (r.ok) { write(readQueue().filter((x) => x.id !== c.id)); done++; }
      else if (r.status >= 500 || r.status === 429 || r.status === 401) break;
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
