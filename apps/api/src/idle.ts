/**
 * Lets a serverless database (billed for the time it is awake) go to sleep when nobody is using the app.
 * Background work runs freely while requests are arriving; when none have arrived for a while it stays quiet, and wakes the database
 * only for a short catch-up pass now and then (collecting shop orders and EDI files, late dock bookings, stock snapshots, audit seals).
 */
export interface IdleOptions { activeMs?: number; catchUpMs?: number; windowMs?: number; now?: () => number }
export interface Job { every: number; run: () => unknown }

export function createIdleGate(o: IdleOptions = {}) {
  const now = o.now ?? Date.now;
  const activeMs = o.activeMs ?? 2 * 60_000, catchUpMs = o.catchUpMs ?? 60 * 60_000, windowMs = o.windowMs ?? 90_000;
  let until = now() + windowMs, nextCatchUp = now() + catchUpMs;
  const jobs: (Job & { last: number })[] = [];

  const awake = () => now() < until;
  return {
    awake,
    /** Someone is using the app. */
    touch() { until = Math.max(until, now() + activeMs); },
    add(job: Job) { jobs.push({ ...job, last: -Infinity }); },
    /** Call every few seconds: runs whatever is due, but only while the database is meant to be awake. */
    tick() {
      const t = now();
      if (t >= nextCatchUp) { until = Math.max(until, t + windowMs); nextCatchUp = t + catchUpMs; }
      if (!awake()) return;
      for (const j of jobs) if (t - j.last >= j.every) { j.last = t; j.run(); }
    },
  };
}
export type IdleGate = ReturnType<typeof createIdleGate>;
