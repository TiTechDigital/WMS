import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import type { Db } from "../db.js";
import { conflict, notFound } from "../errors.js";
import { requirePermission, requireStepUp } from "../plugins/auth.js";
import { newKey, SCOPES } from "../services/api-keys.js";

const Id = z.string().uuid();

/** Settings screen for API keys. The secret is shown once, at creation. */
export function apiKeyRoutes(app: FastifyInstance, db: Db) {
  app.get("/api-keys", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const rows = (await db.query(
      `SELECT id, name, prefix, scopes, site_id AS "siteId", expires_at AS "expiresAt", last_used_at AS "lastUsedAt", revoked_at AS "revokedAt", created_at AS "createdAt"
         FROM api_keys WHERE tenant_id = $1 ORDER BY created_at DESC`, [u.tenantId])).rows;
    return { keys: rows, scopes: SCOPES };
  });
  app.post("/api-keys", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const b = z.object({
      name: z.string().trim().min(1).max(80),
      scopes: z.array(z.enum(SCOPES)).min(1),
      siteId: Id.nullable().default(null),
      expiresAt: z.coerce.date().refine((d) => d.getTime() > Date.now(), "Expiry must be in the future").nullable().default(null),
    }).strict().parse(req.body);
    if (b.siteId && !u.siteIds.includes(b.siteId)) throw notFound("Site");
    const k = newKey();
    const id = (await db.query(
      "INSERT INTO api_keys(tenant_id, name, prefix, key_hash, scopes, site_id, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
      [u.tenantId, b.name, k.prefix, k.hash, [...new Set(b.scopes)], b.siteId, b.expiresAt, u.id])).rows[0].id as string;
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "apikey.created", entity: b.name, details: { scopes: b.scopes } });
    return reply.code(201).send({ id, key: k.key, prefix: k.prefix });
  });
  app.post("/api-keys/:id/revoke", async (req) => {
    const u = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL RETURNING name", [id, u.tenantId]);
    if (!r.rowCount) throw conflict("not_active", "That key does not exist or is already revoked.");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "apikey.revoked", entity: r.rows[0].name });
    return { ok: true };
  });
}
