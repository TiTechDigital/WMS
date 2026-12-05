import type { FastifyInstance, FastifyRequest } from "fastify";
import { localeOf, translate } from "../i18n.js";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { HttpError, notFound } from "../errors.js";
import { createLimiter } from "../rate-limit.js";
import { requireAuth, requirePermission, requireStepUp } from "../plugins/auth.js";
import type { AuthUser } from "../auth/sessions.js";
import { effectiveModules, moduleOfPath, type ModuleKey } from "@/lib/domain/modules";
import type { ChatMessage, LlmProvider } from "../ai/types.js";
import { runChat } from "../ai/orchestrator.js";
import { approveAction, cancelAction, confirmAction, listApprovals, rejectAction } from "../ai/actions.js";
import { cleanText, type SiteInfo } from "../ai/tools/registry.js";

const Id = z.string().uuid();
const Chat = z.object({
  conversationId: Id.optional(),
  message: z.string().trim().min(1).max(2000),
  siteId: Id.optional(),
  path: z.string().max(120).optional(),
  context: z.object({ kind: z.enum(["product", "order", "pallet", "location", "inbound", "shipment"]), ref: z.string().trim().min(1).max(60) }).optional(),
}).strict();
const Settings = z.object({ enabled: z.boolean().optional(), model: z.string().max(80).nullable().optional(), dailyTokenBudget: z.number().int().min(0).max(100_000_000).nullable().optional() }).strict();

export interface AiOptions { provider: LlmProvider; messagesPerMinute?: number; sleep?: (ms: number) => Promise<void>; now?: () => Date }

async function tenantSettings(db: Db, tenantId: string) {
  const r = (await db.query("SELECT enabled, model, daily_token_budget FROM tenant_ai_settings WHERE tenant_id = $1", [tenantId])).rows[0];
  const model = r?.model && config.aiModels.includes(r.model) ? r.model : config.aiModel;
  return { enabled: !!r?.enabled, model, budget: (r?.daily_token_budget ?? config.aiDailyTokensPerTenant) as number };
}
async function usedToday(db: Db, tenantId: string, now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const r = (await db.query("SELECT COALESCE(sum(input_tokens + output_tokens),0)::int AS n FROM ai_usage WHERE tenant_id = $1 AND created_at >= $2", [tenantId, start])).rows[0];
  return r.n as number;
}
async function sitesOf(db: Db, u: AuthUser): Promise<SiteInfo[]> {
  return (await db.query("SELECT id, code, name FROM sites WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY code", [u.tenantId, u.siteIds])).rows;
}

/** What the person is looking at, looked up by the server (tenant and sites enforced) so a made-up reference gives nothing away. */
async function describeContext(db: Db, u: AuthUser, siteIds: string[], c: z.infer<typeof Chat>["context"]): Promise<string | null> {
  if (!c) return null;
  const mods = effectiveModules(u.role, u);
  const can = (...m: ModuleKey[]) => m.some((x) => mods.has(x));
  const t = u.tenantId;
  let row: Record<string, unknown> | undefined;
  switch (c.kind) {
    case "product": if (can("products", "inventory")) row = (await db.query("SELECT sku, name FROM products WHERE tenant_id = $1 AND lower(sku) = lower($2)", [t, c.ref])).rows[0]; return row ? `product ${cleanText(String(row.sku), 40)} (${cleanText(String(row.name), 80)})` : null;
    case "order": if (can("orders", "outbound", "picking", "shipping")) row = (await db.query("SELECT number, customer, status FROM orders WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND lower(number) = lower($3)", [t, siteIds, c.ref])).rows[0]; return row ? `order ${cleanText(String(row.number), 40)} (customer ${cleanText(String(row.customer), 60)}, status ${row.status})` : null;
    case "pallet": if (can("lpns", "inventory")) row = (await db.query("SELECT number, quantity FROM lpns WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND lower(number) = lower($3)", [t, siteIds, c.ref])).rows[0]; return row ? `pallet ${cleanText(String(row.number), 40)}` : null;
    case "location": if (can("locations", "inventory")) row = (await db.query("SELECT code, type FROM locations WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND lower(code) = lower($3) LIMIT 1", [t, siteIds, c.ref])).rows[0]; return row ? `location ${cleanText(String(row.code), 40)} (${row.type})` : null;
    case "inbound": if (can("inbound")) row = (await db.query("SELECT number, supplier, status FROM inbound_orders WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND lower(number) = lower($3)", [t, siteIds, c.ref])).rows[0]; return row ? `inbound order ${cleanText(String(row.number), 40)} (supplier ${cleanText(String(row.supplier), 60)}, status ${row.status})` : null;
    case "shipment": if (can("shipping")) row = (await db.query("SELECT number, carrier FROM shipments WHERE tenant_id = $1 AND site_id = ANY($2::uuid[]) AND lower(number) = lower($3)", [t, siteIds, c.ref])).rows[0]; return row ? `shipment ${cleanText(String(row.number), 40)} (${cleanText(String(row.carrier), 40)})` : null;
  }
}

export function aiRoutes(app: FastifyInstance, db: Db, o: AiOptions) {
  const perMinute = createLimiter(o.messagesPerMinute ?? config.aiMessagesPerMinute, 60_000);
  const now = o.now ?? (() => new Date());

  app.get("/ai/status", async (req) => {
    const u = requireAuth(req);
    const s = await tenantSettings(db, u.tenantId);
    return { available: o.provider.configured, enabled: s.enabled, model: s.model, models: config.aiModels, canManage: u.role === "Admin", dailyTokenBudget: s.budget, usedToday: await usedToday(db, u.tenantId, now()), pendingApprovals: u.role === "Admin" ? (await db.query("SELECT count(*)::int AS n FROM ai_actions WHERE tenant_id = $1 AND status = 'pending_approval'", [u.tenantId])).rows[0].n : 0 };
  });

  app.put("/ai/settings", async (req) => {
    const u = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const b = Settings.parse(req.body);
    if (b.model && !config.aiModels.includes(b.model)) throw new HttpError(422, "unknown_model", `Choose one of: ${config.aiModels.join(", ")}.`);
    await db.query(
      `INSERT INTO tenant_ai_settings(tenant_id, enabled, model, daily_token_budget, updated_by) VALUES ($1, COALESCE($2, false), $3, $4, $5)
       ON CONFLICT (tenant_id) DO UPDATE SET enabled = COALESCE($2, tenant_ai_settings.enabled), model = CASE WHEN $6 THEN $3 ELSE tenant_ai_settings.model END,
         daily_token_budget = CASE WHEN $7 THEN $4 ELSE tenant_ai_settings.daily_token_budget END, updated_by = $5, updated_at = now()`,
      [u.tenantId, b.enabled ?? null, b.model ?? null, b.dailyTokenBudget ?? null, u.id, b.model !== undefined, b.dailyTokenBudget !== undefined]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "ai.settings", entity: "tenant", details: { ...b } });
    return { ok: true };
  });

  app.get("/ai/usage", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const days = (await db.query(
      `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS messages, sum(input_tokens)::int AS "inputTokens", sum(output_tokens)::int AS "outputTokens", round(sum(cost_usd), 6) AS "costUsd"
         FROM ai_usage WHERE tenant_id = $1 AND created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1 DESC`, [u.tenantId])).rows;
    const users = (await db.query(
      `SELECT us.name, count(*)::int AS messages, sum(a.input_tokens + a.output_tokens)::int AS tokens FROM ai_usage a JOIN users us ON us.id = a.user_id
        WHERE a.tenant_id = $1 AND a.created_at > now() - interval '30 days' GROUP BY us.name ORDER BY 3 DESC LIMIT 20`, [u.tenantId])).rows;
    return { days, users, note: "Cost is an estimate from the configured price per million tokens." };
  });

  app.get("/ai/conversations", async (req) => {
    const u = requireAuth(req);
    const rows = (await db.query("SELECT id, title, updated_at AS \"updatedAt\" FROM ai_conversations WHERE tenant_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 40", [u.tenantId, u.id])).rows;
    return { conversations: rows };
  });

  app.get("/ai/conversations/:id", async (req) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    const c = (await db.query("SELECT id, title FROM ai_conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3", [id, u.tenantId, u.id])).rows[0];
    if (!c) throw notFound("Conversation");
    const messages = (await db.query("SELECT id, role, content, tools, sources, created_at AS \"createdAt\" FROM ai_messages WHERE conversation_id = $1 ORDER BY id", [id])).rows;
    const actions = (await db.query("SELECT id, kind, summary, preview, status, result, error, decision_note AS \"note\", created_at AS \"createdAt\" FROM ai_actions WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at", [id, u.id])).rows;
    return { conversation: c, messages, actions };
  });

  app.delete("/ai/conversations/:id", async (req) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("DELETE FROM ai_conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3", [id, u.tenantId, u.id]);
    if (!r.rowCount) throw notFound("Conversation");
    return { ok: true };
  });

  app.post("/ai/actions/:id/confirm", async (req) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    return confirmAction(db, u, id);
  });
  app.get("/ai/approvals", async (req) => listApprovals(db, requireAuth(req)));
  app.post("/ai/actions/:id/approve", async (req) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    return approveAction(db, u, id);
  });
  app.post("/ai/actions/:id/reject", async (req) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    const { note } = z.object({ note: z.string().max(300).optional() }).parse(req.body ?? {});
    return rejectAction(db, u, id, note);
  });
  app.post("/ai/actions/:id/cancel", async (req) => {
    const u = requireAuth(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    return cancelAction(db, u, id);
  });

  app.get("/ai/purchase-drafts", async (req) => {
    const u = requireAuth(req);
    const mods = effectiveModules(u.role, u);
    if (!(["inbound", "planning", "suppliers"] as ModuleKey[]).some((m) => mods.has(m))) throw new HttpError(403, "forbidden", "You do not have access to purchasing.");
    const rows = (await db.query("SELECT d.number, d.supplier, d.note, d.lines, d.created_at AS \"createdAt\", s.code AS site FROM purchase_drafts d JOIN sites s ON s.id = d.site_id WHERE d.tenant_id = $1 AND d.site_id = ANY($2::uuid[]) ORDER BY d.created_at DESC LIMIT 100", [u.tenantId, u.siteIds])).rows;
    return { drafts: rows };
  });

  app.post("/ai/chat", async (req: FastifyRequest, reply) => {
    const u = requireAuth(req);
    if (!o.provider.configured) throw new HttpError(503, "ai_unavailable", "Stokka AI is not set up on this server yet.");
    const settings = await tenantSettings(db, u.tenantId);
    if (!settings.enabled) throw new HttpError(403, "ai_disabled", "Stokka AI is switched off for your company. An Admin can turn it on.");
    const wait = perMinute.hit(u.id);
    if (wait) { reply.header("retry-after", String(wait)); throw new HttpError(429, "rate_limited", `You are sending messages too fast. Try again in ${wait} seconds.`); }
    const body = Chat.parse(req.body);
    if ((await usedToday(db, u.tenantId, now())) >= settings.budget) throw new HttpError(429, "budget_exceeded", "Your company's daily AI allowance is used up. It resets at midnight UTC, or an Admin can raise it.");
    const sites = await sitesOf(db, u);
    if (body.siteId && !sites.some((s) => s.id === body.siteId)) throw notFound("Site");
    const active = sites.find((s) => s.id === body.siteId) ?? null;

    let conversationId = body.conversationId;
    if (conversationId) {
      if (!(await db.query("SELECT 1 FROM ai_conversations WHERE id = $1 AND tenant_id = $2 AND user_id = $3", [conversationId, u.tenantId, u.id])).rowCount) throw notFound("Conversation");
    } else {
      conversationId = (await db.query("INSERT INTO ai_conversations(tenant_id, user_id, site_id, title) VALUES ($1,$2,$3,$4) RETURNING id", [u.tenantId, u.id, active?.id ?? null, cleanText(body.message, 60)])).rows[0].id as string;
    }
    const prior = (await db.query("SELECT role, content FROM ai_messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 12", [conversationId])).rows.reverse() as { role: "user" | "assistant"; content: string }[];
    const history: ChatMessage[] = prior.map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
    await db.query("INSERT INTO ai_messages(conversation_id, tenant_id, role, content) VALUES ($1,$2,'user',$3)", [conversationId, u.tenantId, body.message]);

    const mods = effectiveModules(u.role, u);
    const screenMod = body.path ? moduleOfPath(body.path) : null;
    const viewing = await describeContext(db, u, sites.map((s) => s.id), body.context);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
    const send = (event: string, data: unknown) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    send("meta", { conversationId, model: settings.model });
    try {
      const out = await runChat({ db, provider: o.provider, model: settings.model, user: u, sites, activeSite: active, conversationId, history, message: body.message, locale: localeOf(req), screen: screenMod && mods.has(screenMod) ? screenMod : null, viewing, emit: send, signal: ac.signal, sleep: o.sleep, now, log: (e) => req.log.error(e) });
      const price = config.aiPrices[settings.model];
      const cost = price ? (out.usage.input * price[0] + out.usage.output * price[1]) / 1_000_000 : null;
      await db.query("INSERT INTO ai_usage(tenant_id, user_id, model, input_tokens, output_tokens, cost_usd) VALUES ($1,$2,$3,$4,$5,$6)", [u.tenantId, u.id, settings.model, out.usage.input, out.usage.output, cost]);
      if (out.text.trim()) {
        await db.query("INSERT INTO ai_messages(conversation_id, tenant_id, role, content, tools, sources) VALUES ($1,$2,'assistant',$3,$4,$5)", [conversationId, u.tenantId, out.text, JSON.stringify(out.tools), JSON.stringify(out.sources)]);
        await db.query("UPDATE ai_conversations SET updated_at = now() WHERE id = $1", [conversationId]);
      }
      if (!out.complete) send("error", { code: "too_many_steps", message: translate("That needed too many steps. Try a narrower question.", localeOf(req)) });
      send("sources", { sources: out.sources, toolsUsed: out.tools.length });
      send("done", { usage: { input: out.usage.input, output: out.usage.output }, complete: out.complete });
    } catch (e) {
      if (!ac.signal.aborted) {
        const pe = e as { status?: number; message?: string; name?: string };
        req.log.error({ err: e instanceof Error ? e.name : "error", status: pe.status }, "ai chat failed");
        send("error", { code: pe.name === "ProviderError" || pe.status !== undefined ? "provider_unavailable" : "failed", message: pe.name === "ProviderError" ? pe.message : translate("Stokka AI could not answer right now.", localeOf(req)) });
      }
    } finally {
      res.end();
    }
  });
}
