/** Fixed-window counter per key. In memory: enough for one API process; use a shared store when running several. */
export function createLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, { n: number; reset: number }>();
  return {
    /** Returns seconds to wait when over the limit, otherwise 0. */
    hit(key: string): number {
      const t = now();
      const h = hits.get(key);
      if (!h || h.reset <= t) {
        hits.set(key, { n: 1, reset: t + windowMs });
        if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
        return 0;
      }
      h.n++;
      return h.n > max ? Math.ceil((h.reset - t) / 1000) : 0;
    },
  };
}
