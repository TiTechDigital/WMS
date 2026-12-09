import type { Db } from "./db.js";

/**
 * Fixed-window counter kept in the database, so every API instance counts the same requests.
 * Returns seconds to wait when over the limit, otherwise 0. If the database cannot be reached the request is let through
 * (a counter must never take the API down).
 */
export async function hitShared(db: Db, key: string, max: number, windowMs: number, now = Date.now()): Promise<number> {
  const start = Math.floor(now / windowMs) * windowMs;
  try {
    const n = (await db.query<{ n: number }>(
      "INSERT INTO rate_hits(key, window_start, n) VALUES ($1,$2,1) ON CONFLICT (key, window_start) DO UPDATE SET n = rate_hits.n + 1 RETURNING n", [key, start])).rows[0].n;
    // Old windows are tidied up now and then.
    if (Math.random() < 0.01) void db.query("DELETE FROM rate_hits WHERE window_start < $1", [start - windowMs * 2]).catch(() => undefined);
    return n > max ? Math.ceil((start + windowMs - now) / 1000) : 0;
  } catch { return 0; }
}
