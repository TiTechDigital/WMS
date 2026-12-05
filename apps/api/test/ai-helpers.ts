import { afterAll, beforeAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createPool, type Db } from "../src/db.js";
import { createScriptedProvider, type Step } from "../src/ai/scripted-provider.js";
import type { ProviderEvent } from "../src/ai/types.js";
import { login, resetDb, seedWorld, type World } from "./helpers.js";

export interface SseEvent { event: string; data: Record<string, unknown> }
export const parseSse = (payload: string): SseEvent[] => payload.split("\n\n").filter((b) => b.startsWith("event:")).map((b) => { const [e, d] = b.split("\n"); return { event: e.slice(6).trim(), data: JSON.parse(d.slice(5)) }; });

/** Scripts are plain functions of the request, so a test says exactly what the "model" does at each step. */
export function useAiApp(opts: { messagesPerMinute?: number } = {}) {
  const ctx = {} as { db: Db; app: FastifyInstance; world: World; provider: ReturnType<typeof createScriptedProvider>; script: Step; sleeps: number[] };
  const text = (t: string): ProviderEvent[] => [{ type: "text", text: t }, { type: "usage", input: 100, output: 20 }];
  beforeAll(async () => {
    ctx.db = createPool();
    ctx.sleeps = [];
    ctx.provider = createScriptedProvider((req, turn) => ctx.script(req, turn));
    ctx.app = buildApp(ctx.db, { aiProvider: ctx.provider, aiMessagesPerMinute: opts.messagesPerMinute ?? 1000, aiSleep: async (ms) => { ctx.sleeps.push(ms); } });
    await ctx.app.ready();
  });
  beforeEach(async () => {
    await resetDb(ctx.db);
    ctx.world = await seedWorld(ctx.db);
    ctx.provider.calls.length = 0;
    ctx.script = () => text("ok");
    await ctx.db.query("INSERT INTO tenant_ai_settings(tenant_id, enabled) VALUES ($1, true)", [ctx.world.tenantId]);
  });
  afterAll(async () => { await ctx.app.close(); await ctx.db.end(); });

  const as = async (role: "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin", w: World = ctx.world) => (await login(ctx.app, w.users[role].email, w === ctx.world ? "acme" : "other")).cookie;
  const chat = async (cookie: string, body: object) => {
    const res = await ctx.app.inject({ method: "POST", url: "/ai/chat", headers: { cookie }, payload: body });
    return { res, events: res.headers["content-type"]?.toString().includes("event-stream") ? parseSse(res.payload) : [] };
  };
  const call = (cookie: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });
  /** A model that calls these tools in turn, then writes `final` once it has seen the results. */
  const callsThen = (calls: { name: string; args: object }[], final = "Done.") => ((req: Parameters<Step>[0]) => {
    const toolMsgs = req.messages.filter((m) => m.role === "tool").length;
    if (toolMsgs < calls.length) return [{ type: "tool_calls", calls: [{ id: `c${toolMsgs}`, name: calls[toolMsgs].name, arguments: JSON.stringify(calls[toolMsgs].args) }] }, { type: "usage", input: 50, output: 5 }] as ProviderEvent[];
    return text(final);
  });
  /** The result of the nth tool call, as the model saw it. */
  const toolResult = (n = 0) => { const last = ctx.provider.calls[ctx.provider.calls.length - 1]; return JSON.parse(last.messages.filter((m) => m.role === "tool")[n].content ?? "{}") as { ok: boolean; error?: string; data?: Record<string, any>; truncated?: boolean }; };
  return { ctx, as, chat, call, text, callsThen, toolResult };
}

export async function seedStock(db: Db, w: World, o: { sku?: string; name?: string; loc?: string; locType?: string; total?: number; reserved?: number; lot?: string; expires?: Date | null; hold?: string | null; min?: number; max?: number; capacity?: number } = {}) {
  const t = w.tenantId, s = w.siteId;
  let p = (await db.query("SELECT id FROM products WHERE tenant_id = $1 AND sku = $2", [t, o.sku ?? "WIDGET-1"])).rows[0]?.id as string | undefined;
  if (!p) p = (await db.query("INSERT INTO products(tenant_id, sku, name, min_stock, max_stock) VALUES ($1,$2,$3,$4,$5) RETURNING id", [t, o.sku, o.name ?? o.sku, o.min ?? 0, o.max ?? o.min ?? 0])).rows[0].id;
  else if (o.min !== undefined || o.max !== undefined) await db.query("UPDATE products SET min_stock = COALESCE($2, min_stock), max_stock = GREATEST(COALESCE($3, max_stock), COALESCE($2, min_stock)) WHERE id = $1", [p, o.min ?? null, o.max ?? null]);
  let l = (await db.query("SELECT id FROM locations WHERE tenant_id = $1 AND site_id = $2 AND code = $3", [t, s, o.loc ?? "A-01"])).rows[0]?.id as string | undefined;
  if (!l) l = (await db.query("INSERT INTO locations(tenant_id, site_id, code, type, capacity) VALUES ($1,$2,$3,$4,$5) RETURNING id", [t, s, o.loc, o.locType ?? "pallet", o.capacity ?? 0])).rows[0].id;
  else if (o.capacity !== undefined) await db.query("UPDATE locations SET capacity = $2 WHERE id = $1", [l, o.capacity]);
  const inv = (await db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, expires_at, total, reserved, hold) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [t, s, p, l, o.lot ?? "", o.expires ?? null, o.total ?? 10, o.reserved ?? 0, o.hold ?? null])).rows[0].id as string;
  return { productId: p!, locationId: l!, inventoryId: inv };
}
