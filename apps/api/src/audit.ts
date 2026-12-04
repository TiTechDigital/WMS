import type { Db, Tx } from "./db.js";

export async function audit(db: Db | Tx, e: { tenantId: string; userId?: string | null; action: string; entity?: string; details?: Record<string, unknown> }) {
  await db.query("INSERT INTO audit_log(tenant_id, user_id, action, entity, details) VALUES ($1,$2,$3,$4,$5)", [e.tenantId, e.userId ?? null, e.action, e.entity ?? null, JSON.stringify(e.details ?? {})]);
}
