import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { ADAPTERS, adapterFor, CarrierError } from "../carriers/index.js";
import { asHttp, type CarrierService } from "../carriers/service.js";
import { AddressSchema } from "./shipments.js";

const Id = z.string().uuid();
const Config = z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 20_000, "The settings are too large.");
const Creds = z.record(z.string().max(40), z.string().max(500));
const Body = z.object({
  kind: z.enum(["gls", "brt", "dhl", "ups", "custom"]), name: z.string().trim().min(1).max(60), testMode: z.boolean().default(true), active: z.boolean().default(true),
  config: Config.default({}), sender: AddressSchema, credentials: Creds.default({}),
});

/** What the browser may see of an account: everything except the secrets. */
const present = (r: { id: string; kind: string; name: string; active: boolean; testMode: boolean; config: Record<string, unknown>; secretKeys: string[] }) =>
  ({ id: r.id, kind: r.kind, name: r.name, active: r.active, testMode: r.testMode, config: r.config, connected: r.secretKeys.length > 0 || r.kind === "custom", secretKeys: r.secretKeys });

export function carrierRoutes(app: FastifyInstance, db: Db, carriers: CarrierService) {
  /** The carriers that can be connected and the settings each one needs (the screen builds its form from this). */
  app.get("/carriers/kinds", async (req) => {
    requireAuth(req);
    return { kinds: Object.values(ADAPTERS).map((a) => ({ kind: a.kind, label: a.label, fields: a.fields, canVoid: a.canVoid })) };
  });

  app.get("/carriers/accounts", async (req) => {
    const u = requireAuth(req);
    const rows = (await db.query("SELECT id, kind, name, active, test_mode AS \"testMode\", config, credentials FROM carrier_accounts WHERE tenant_id = $1 ORDER BY name", [u.tenantId])).rows;
    return { accounts: rows.map((r) => present({ ...r, secretKeys: r.credentials ? Object.keys(carriers.open(r.credentials)) : [] })) };
  });

  const validated = (b: z.infer<typeof Body>, credentials: Record<string, string>) => {
    const adapter = adapterFor(b.kind)!;
    const config = { ...b.config, sender: b.sender };
    try { adapter.validate(config, credentials); } catch (e) { if (e instanceof CarrierError) throw new HttpError(422, "invalid_carrier", e.message); throw e; }
    return config;
  };

  app.post("/carriers/accounts", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = Body.parse(req.body);
    const config = validated(b, b.credentials);
    const sealed = carriers.seal(b.kind === "custom" ? {} : b.credentials);
    try {
      const r = await db.query("INSERT INTO carrier_accounts(tenant_id, kind, name, active, test_mode, config, credentials) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, b.kind, b.name, b.active, b.testMode, JSON.stringify(config), sealed]);
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "carrier.connected", entity: b.name, details: { kind: b.kind } });
      return reply.code(201).send({ id: r.rows[0].id });
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A carrier account with that name already exists."); throw e; }
  });

  /** Changing an account. Secrets left blank keep their old value, so editing the sender address never means retyping the password. */
  app.put("/carriers/accounts/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Body.parse(req.body);
    const old = (await db.query("SELECT kind, credentials FROM carrier_accounts WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!old) throw notFound("Carrier account");
    if (old.kind !== b.kind) throw conflict("kind_locked", "A carrier account cannot change its carrier. Add a new one.");
    const merged = { ...carriers.open(old.credentials), ...Object.fromEntries(Object.entries(b.credentials).filter(([, v]) => v.trim() !== "")) };
    const config = validated(b, merged);
    try {
      await db.query("UPDATE carrier_accounts SET name = $1, active = $2, test_mode = $3, config = $4, credentials = $5 WHERE id = $6 AND tenant_id = $7", [b.name, b.active, b.testMode, JSON.stringify(config), carriers.seal(b.kind === "custom" ? {} : merged), id, u.tenantId]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A carrier account with that name already exists."); throw e; }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "carrier.updated", entity: b.name });
    return { ok: true };
  });

  app.delete("/carriers/accounts/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const a = (await db.query("SELECT name FROM carrier_accounts WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!a) throw notFound("Carrier account");
    try { await db.query("DELETE FROM carrier_accounts WHERE id = $1 AND tenant_id = $2", [id, u.tenantId]); }
    catch (e) { if ((e as { code?: string }).code === "23503") throw conflict("in_use", "Shipments were made with this account, so it cannot be deleted. Switch it off instead."); throw e; }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "carrier.removed", entity: a.name });
    return { ok: true };
  });

  /** Proves the saved settings work, without creating a shipment. */
  app.post("/carriers/accounts/:id/test", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const { adapter, ctx } = await carriers.account(db, u.tenantId, id);
    try { return await adapter.test(ctx); }
    catch (e) { if (e instanceof CarrierError) return { ok: false, message: e.message }; return asHttp(e); }
  });
}
