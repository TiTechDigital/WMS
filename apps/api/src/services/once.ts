import type { Tx } from "../db.js";

/** The idempotency key a device put in the body of its request, if it is a usable one. */
export function bodyKey(body: unknown): string | undefined {
  const k = (body as { idempotencyKey?: unknown } | null | undefined)?.idempotencyKey;
  return typeof k === "string" && k.length >= 8 && k.length <= 80 ? k : undefined;
}

/**
 * Does the work once per key. The key is claimed inside the same transaction as the work: if the work fails, the key is not kept
 * (so the change can be sent again), and two requests with one key at the same time are serialised by the primary key,
 * the second one waiting and then receiving the first one's answer. Without a key the work just runs.
 */
export async function once<T>(tx: Tx, tenantId: string, key: string | undefined, work: () => Promise<T>): Promise<T> {
  if (!key) return work();
  const claimed = await tx.query("INSERT INTO request_keys(tenant_id, idem_key) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING 1", [tenantId, key]);
  if (!claimed.rowCount) {
    const seen = (await tx.query("SELECT result FROM request_keys WHERE tenant_id = $1 AND idem_key = $2", [tenantId, key])).rows[0];
    return (seen?.result ?? {}) as T;
  }
  if (Math.random() < 0.01) await tx.query("DELETE FROM request_keys WHERE tenant_id = $1 AND created_at < now() - interval '30 days'", [tenantId]);
  const out = await work();
  await tx.query("UPDATE request_keys SET result = $3 WHERE tenant_id = $1 AND idem_key = $2", [tenantId, key, JSON.stringify(out ?? {})]);
  return out;
}
