import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { CHANNELS, channelFor, ChannelError } from "../channels/index.js";
import type { ChannelService } from "../channels/service.js";

const Id = z.string().uuid();
const Body = z.object({
  kind: z.enum(["shopify", "woocommerce", "amazon", "ebay"]), name: z.string().trim().min(1).max(60), siteId: Id, customer: z.string().trim().max(120).default(""),
  active: z.boolean().default(true), syncOrders: z.boolean().default(true), syncStock: z.boolean().default(false), sandbox: z.boolean().default(false), backfillDays: z.number().int().min(0).max(30).default(0),
  config: z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length < 5000, "The settings are too large.").default({}), credentials: z.record(z.string().max(40), z.string().max(2000)).default({}),
});

/** Sales channels: connect a shop, see what came in, push stock back. Everything here needs the settings permission, except reading. */
export function channelRoutes(app: FastifyInstance, db: Db, channels: ChannelService) {
  const checked = (b: z.infer<typeof Body>, credentials: Record<string, string>) => {
    const adapter = channelFor(b.kind)!;
    const config = { ...b.config, ...(b.sandbox ? { sandbox: true } : {}) };
    try { adapter.validate(config, credentials); } catch (e) { if (e instanceof ChannelError) throw new HttpError(422, "invalid_channel", e.message); throw e; }
    return config;
  };

  app.get("/channels/kinds", async (req) => { requireAuth(req); return { kinds: Object.values(CHANNELS).map((a) => ({ kind: a.kind, label: a.label, fields: a.fields })) }; });

  app.get("/channels/accounts", async (req) => {
    const u = requireAuth(req);
    const rows = (await db.query(`SELECT a.id, a.kind, a.name, a.site_id AS "siteId", a.customer, a.active, a.sync_orders AS "syncOrders", a.sync_stock AS "syncStock", a.config, a.credentials,
        a.last_order_sync_at AS "lastOrderSyncAt", a.last_stock_sync_at AS "lastStockSyncAt", a.last_error AS "lastError",
        (SELECT count(*)::int FROM channel_orders c WHERE c.account_id = a.id) AS imported, (SELECT count(*)::int FROM channel_issues i WHERE i.account_id = a.id) AS waiting
        FROM channel_accounts a WHERE a.tenant_id = $1 ORDER BY a.name`, [u.tenantId])).rows;
    return { accounts: rows.map(({ credentials, config, ...r }) => ({ ...r, sandbox: Boolean(config.sandbox), config: { ...config, sandbox: undefined }, secretKeys: credentials ? Object.keys(channels.open(credentials)) : [] })) };
  });

  app.post("/channels/accounts", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = Body.parse(req.body);
    requireSite(u, b.siteId);
    const config = checked(b, b.credentials);
    const sealed = channels.seal(b.credentials);
    try {
      const r = await db.query("INSERT INTO channel_accounts(tenant_id, site_id, kind, name, customer, active, sync_orders, sync_stock, config, credentials, orders_cursor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() - make_interval(days => $11)) RETURNING id",
        [u.tenantId, b.siteId, b.kind, b.name, b.customer, b.active, b.syncOrders, b.syncStock, JSON.stringify(config), sealed, b.backfillDays]);
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "channel.connected", entity: b.name, details: { kind: b.kind } });
      return reply.code(201).send({ id: r.rows[0].id });
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A sales channel with that name already exists."); throw e; }
  });

  app.put("/channels/accounts/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Body.parse(req.body);
    requireSite(u, b.siteId);
    const old = (await db.query("SELECT kind, credentials FROM channel_accounts WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!old) throw notFound("Sales channel");
    if (old.kind !== b.kind) throw conflict("kind_locked", "A sales channel cannot change its type. Add a new one.");
    const merged = { ...channels.open(old.credentials), ...Object.fromEntries(Object.entries(b.credentials).filter(([, v]) => v.trim() !== "")) };
    const config = checked(b, merged);
    try {
      await db.query("UPDATE channel_accounts SET name = $1, site_id = $2, customer = $3, active = $4, sync_orders = $5, sync_stock = $6, config = $7, credentials = $8 WHERE id = $9 AND tenant_id = $10",
        [b.name, b.siteId, b.customer, b.active, b.syncOrders, b.syncStock, JSON.stringify(config), channels.seal(merged), id, u.tenantId]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A sales channel with that name already exists."); throw e; }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "channel.updated", entity: b.name });
    return { ok: true };
  });

  app.delete("/channels/accounts/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const a = (await db.query("DELETE FROM channel_accounts WHERE id = $1 AND tenant_id = $2 RETURNING name", [id, u.tenantId])).rows[0];
    if (!a) throw notFound("Sales channel");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "channel.removed", entity: a.name });
    return { ok: true };
  });

  app.post("/channels/accounts/:id/test", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const { adapter, ctx } = await channels.load(db, u.tenantId, id);
    try {
      const why = adapter.guard ? await adapter.guard(ctx) : null;
      if (why) return { ok: false, message: why };
      return await adapter.test(ctx);
    } catch (e) { if (e instanceof ChannelError) return { ok: false, message: e.message }; throw e; }
  });

  /** Run a pass now instead of waiting for the next one. */
  app.post("/channels/accounts/:id/sync", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    return channels.syncAccount(db, u.tenantId, id);
  });

  /** Orders that could not come in yet, and why. */
  app.get("/channels/issues", async (req) => {
    const u = requireAuth(req);
    const rows = (await db.query(`SELECT i.id, a.name AS channel, i.external_number AS "number", i.message, i.updated_at AS "updatedAt" FROM channel_issues i JOIN channel_accounts a ON a.id = i.account_id WHERE i.tenant_id = $1 ORDER BY i.created_at DESC LIMIT 200`, [u.tenantId])).rows;
    return { issues: rows };
  });
  app.delete("/channels/issues/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    if (!(await db.query("DELETE FROM channel_issues WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rowCount) throw notFound("Issue");
    return { ok: true };
  });
}
