import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { ADAPTERS, adapterFor, CarrierError } from "../carriers/index.js";
import { asHttp, type CarrierService } from "../carriers/service.js";
import { AddressSchema } from "./shipments.js";
import { catalogById } from "@/lib/domain/carrier-catalog";
import { sendMail } from "../services/mail.js";

const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v));
export interface CarrierRouteOptions { reviewers?: string[] }

const Id = z.string().uuid();
const Config = z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 20_000, "The settings are too large.");
const Creds = z.record(z.string().max(40), z.string().max(500));
const Body = z.object({
  kind: z.enum(["gls", "brt", "dhl", "ups", "fedex", "easypost", "sendcloud", "stokka", "custom"]), catalogId: z.string().max(40).optional(), name: z.string().trim().min(1).max(60), testMode: z.boolean().default(true), active: z.boolean().default(true),
  config: Config.default({}), sender: AddressSchema, credentials: Creds.default({}),
});

/** What the browser may see of an account: everything except the secrets. */
const present = (r: { id: string; kind: string; name: string; active: boolean; testMode: boolean; config: Record<string, unknown>; secretKeys: string[]; catalogId: string | null; reviewStatus: string; reviewNote: string | null }) =>
  ({ id: r.id, kind: r.kind, name: r.name, active: r.active, testMode: r.testMode, config: r.config, connected: r.kind === "custom" ? r.reviewStatus === "approved" : r.kind === "stokka" ? true : r.secretKeys.length > 0, secretKeys: r.secretKeys, catalogId: r.catalogId, reviewStatus: r.reviewStatus, reviewNote: r.reviewNote });

export function carrierRoutes(app: FastifyInstance, db: Db, carriers: CarrierService, opts: CarrierRouteOptions = {}) {
  /** Tells the reviewers a custom connection is waiting. Best effort: a missing mail setup never blocks the customer. */
  const notifyReviewers = async (tenantId: string, name: string) => {
    const company = ((await db.query("SELECT name FROM tenants WHERE id = $1", [tenantId])).rows[0]?.name as string | undefined) ?? "A company";
    for (const to of opts.reviewers ?? []) void sendMail({ to, subject: `Stokka: custom carrier waiting for review (${name})`, text: `${company} asked to connect "${name}" as a custom carrier. Review it in Stokka under Platform → Carrier reviews.` }).catch(() => undefined);
  };
  const checkCatalog = (id?: string) => { if (id && !catalogById(id)) throw new HttpError(422, "unknown_carrier", "That carrier is not in the list."); };
  /** The carriers that can be connected and the settings each one needs (the screen builds its form from this). */
  app.get("/carriers/kinds", async (req) => {
    requireAuth(req);
    return { kinds: Object.values(ADAPTERS).map((a) => ({ kind: a.kind, label: a.label, fields: a.fields, canVoid: a.canVoid })) };
  });

  app.get("/carriers/accounts", async (req) => {
    const u = requireAuth(req);
    const rows = (await db.query("SELECT id, kind, name, active, test_mode AS \"testMode\", config, credentials, catalog_id AS \"catalogId\", review_status AS \"reviewStatus\", review_note AS \"reviewNote\" FROM carrier_accounts WHERE tenant_id = $1 ORDER BY name", [u.tenantId])).rows;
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
    checkCatalog(b.catalogId);
    const sealed = carriers.seal(b.kind === "custom" ? {} : b.credentials);
    if (b.kind === "stokka" && !carriers.platformReady()) throw new HttpError(503, "shipping_not_configured", "Stokka Shipping is not switched on yet. Please contact Stokka.");
    const custom = b.kind === "custom"; // a custom connection waits for Stokka's review and cannot be used (or switched on) until it is approved
    try {
      const r = await db.query("INSERT INTO carrier_accounts(tenant_id, kind, name, active, test_mode, config, credentials, catalog_id, review_status, submitted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        [u.tenantId, b.kind, b.name, custom ? false : b.active, b.testMode, JSON.stringify(config), sealed, b.catalogId ?? null, custom ? "pending" : "approved", custom ? new Date() : null]);
      if (b.kind === "stokka") await db.query("INSERT INTO shipping_terms(tenant_id) VALUES ($1) ON CONFLICT DO NOTHING", [u.tenantId]);
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: custom ? "carrier.review_requested" : "carrier.connected", entity: b.name, details: { kind: b.kind } });
      if (custom) void notifyReviewers(u.tenantId, b.name).catch(() => undefined);
      return reply.code(201).send({ id: r.rows[0].id, reviewStatus: custom ? "pending" : "approved" });
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A carrier account with that name already exists."); throw e; }
  });

  /** Changing an account. Secrets left blank keep their old value, so editing the sender address never means retyping the password. */
  app.put("/carriers/accounts/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Body.parse(req.body);
    checkCatalog(b.catalogId);
    const old = (await db.query("SELECT kind, name, credentials, config, catalog_id AS \"catalogId\", review_status AS \"reviewStatus\" FROM carrier_accounts WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!old) throw notFound("Carrier account");
    if (old.kind !== b.kind) throw conflict("kind_locked", "A carrier account cannot change its carrier. Add a new one.");
    const merged = { ...carriers.open(old.credentials), ...Object.fromEntries(Object.entries(b.credentials).filter(([, v]) => v.trim() !== "")) };
    const config = validated(b, merged);
    // Any change to a custom connection (its name, prices, links, sender) goes back to review, so an approved one cannot be turned into something else.
    const changed = b.kind === "custom" && (old.name !== b.name || canon(old.config) !== canon(config) || (old.catalogId ?? null) !== (b.catalogId ?? null));
    const status = b.kind !== "custom" ? "approved" : changed ? "pending" : old.reviewStatus;
    try {
      await db.query("UPDATE carrier_accounts SET name = $1, active = $2, test_mode = $3, config = $4, credentials = $5, catalog_id = $6, review_status = $7, review_note = CASE WHEN $8 THEN NULL ELSE review_note END, submitted_at = CASE WHEN $8 THEN now() ELSE submitted_at END WHERE id = $9 AND tenant_id = $10",
        [b.name, status === "approved" ? b.active : false, b.testMode, JSON.stringify(config), carriers.seal(b.kind === "custom" ? {} : merged), b.catalogId ?? null, status, changed, id, u.tenantId]);
      if (changed) void notifyReviewers(u.tenantId, b.name).catch(() => undefined);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A carrier account with that name already exists."); throw e; }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "carrier.updated", entity: b.name });
    return { ok: true, reviewStatus: status };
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

  /** What this company pays through Stokka Shipping, and what it has used. The company never sees Stokka's own costs. */
  app.get("/shipping/stokka", async (req) => {
    const u = requireAuth(req);
    const terms = (await db.query("SELECT markup_pct::float8 AS \"markupPct\", label_fee::float8 AS \"labelFee\", monthly_fee::float8 AS \"monthlyFee\", credit_limit::float8 AS \"creditLimit\" FROM shipping_terms WHERE tenant_id = $1", [u.tenantId])).rows[0] ?? { markupPct: 15, labelFee: 0.25, monthlyFee: 0, creditLimit: 200 };
    const usage = (await db.query("SELECT id, kind, description, price::float8 AS price, currency, invoiced_at AS \"invoicedAt\", created_at AS \"createdAt\" FROM shipping_usage WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 200", [u.tenantId])).rows;
    const owed = (await db.query("SELECT COALESCE(sum(price),0)::float8 AS v FROM shipping_usage WHERE tenant_id = $1 AND invoiced_at IS NULL", [u.tenantId])).rows[0].v as number;
    return { available: carriers.platformReady(), terms, owed, usage };
  });

  /** Proves the saved settings work, without creating a shipment. */
  app.post("/carriers/accounts/:id/test", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const { adapter, ctx } = await carriers.account(db, u.tenantId, id, true);
    try { return await adapter.test(ctx); }
    catch (e) { if (e instanceof CarrierError) return { ok: false, message: e.message }; return asHttp(e); }
  });
}
