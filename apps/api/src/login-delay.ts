/**
 * Progressive delay after wrong passwords: the n-th recent failure for the same company+email waits base * 2^(n-1) ms (capped) before the
 * answer is sent. It is keyed by what was typed, not by whether the account exists, so the delay says nothing about which accounts are real.
 */
export function createLoginDelay(baseMs: number, capMs = 4000, windowMs = 10 * 60_000, now: () => number = Date.now) {
  const fails = new Map<string, { n: number; at: number }>();
  return {
    /** Records a failure and returns how long to wait before answering. */
    failure(key: string): number {
      const t = now();
      if (fails.size > 10_000) for (const [k, v] of fails) if (t - v.at > windowMs) fails.delete(k);
      const cur = fails.get(key);
      const n = cur && t - cur.at <= windowMs ? cur.n + 1 : 1;
      fails.set(key, { n, at: t });
      return baseMs <= 0 ? 0 : Math.min(capMs, baseMs * 2 ** (n - 1));
    },
    success(key: string) { fails.delete(key); },
  };
}
