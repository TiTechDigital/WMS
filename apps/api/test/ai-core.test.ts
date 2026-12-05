import { describe, expect, it, vi } from "vitest";
import { createGroqProvider } from "../src/ai/groq.js";
import { ProviderError } from "../src/ai/types.js";
import { seedWorld, runtimeDb } from "./helpers.js";
import { seedStock, useAiApp } from "./ai-helpers.js";

const t = useAiApp();
const { ctx, as, chat, call, text, callsThen, toolResult } = t;

describe("switching it on", () => {
  it("is off until an Admin turns it on, and only an Admin can", async () => {
    await ctx.db.query("DELETE FROM tenant_ai_settings");
    const mgr = await as("Manager");
    const r = await chat(mgr, { message: "hello" });
    expect(r.res.statusCode).toBe(403);
    expect(r.res.json().error).toBe("ai_disabled");
    expect((await call(mgr, "PUT", "/ai/settings", { enabled: true })).statusCode).toBe(403);
    expect((await call(await as("Admin"), "PUT", "/ai/settings", { enabled: true, model: "openai/gpt-oss-120b" })).statusCode).toBe(200);
    expect((await chat(mgr, { message: "hello" })).res.statusCode).toBe(200);
    const st = (await call(mgr, "GET", "/ai/status")).json();
    expect(st).toMatchObject({ available: true, enabled: true, model: "openai/gpt-oss-120b", canManage: false });
    expect((await call(await as("Admin"), "PUT", "/ai/settings", { model: "gpt-9000" })).statusCode).toBe(422);
    expect((await call("", "GET", "/ai/status")).statusCode).toBe(401);
    expect((await chat("", { message: "hi" })).res.statusCode).toBe(401);
  });

  it("reports itself unavailable when no model key is configured", async () => {
    const { buildApp } = await import("../src/app.js");
    const app = buildApp(runtimeDb(), { aiProvider: createGroqProvider({ apiKey: "" }) });
    await app.ready();
    const { login } = await import("./helpers.js");
    const { cookie } = await login(app, ctx.world.users.Manager.email);
    const res = await app.inject({ method: "POST", url: "/ai/chat", headers: { cookie }, payload: { message: "hi" } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe("ai_unavailable");
    expect((await app.inject({ method: "GET", url: "/ai/status", headers: { cookie } })).json().available).toBe(false);
    await app.close();
  });
});

describe("a conversation", () => {
  it("streams the answer, keeps the history and sends it back to the model", async () => {
    ctx.script = () => text("Hello there");
    const mgr = await as("Manager");
    const a = await chat(mgr, { message: "First question" });
    expect(a.events.map((e) => e.event)).toEqual(["meta", "delta", "sources", "done"]);
    const id = a.events[0].data.conversationId as string;
    expect(a.events[1].data.text).toBe("Hello there");

    ctx.script = () => text("Second answer");
    await chat(mgr, { conversationId: id, message: "Second question" });
    const seen = ctx.provider.calls[ctx.provider.calls.length - 1].messages;
    expect(seen.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(seen[1].content).toBe("First question");
    expect(seen[2].content).toBe("Hello there");

    const list = (await call(mgr, "GET", "/ai/conversations")).json().conversations;
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("First question");
    const full = (await call(mgr, "GET", `/ai/conversations/${id}`)).json();
    expect(full.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect((await call(mgr, "DELETE", `/ai/conversations/${id}`)).statusCode).toBe(200);
    expect((await call(mgr, "GET", `/ai/conversations/${id}`)).statusCode).toBe(404);
  });

  it("is private to the person and the company", async () => {
    const mgr = await as("Manager");
    const id = (await chat(mgr, { message: "private" })).events[0].data.conversationId as string;
    const op = await as("Operator");
    expect((await call(op, "GET", `/ai/conversations/${id}`)).statusCode).toBe(404);
    expect((await call(op, "DELETE", `/ai/conversations/${id}`)).statusCode).toBe(404);
    expect((await chat(op, { conversationId: id, message: "let me in" })).res.statusCode).toBe(404);
    expect((await call(op, "GET", "/ai/conversations")).json().conversations).toHaveLength(0);
    const other = await seedWorld(ctx.db, "other");
    await ctx.db.query("INSERT INTO tenant_ai_settings(tenant_id, enabled) VALUES ($1, true)", [other.tenantId]);
    const theirs = await as("Admin", other);
    expect((await call(theirs, "GET", `/ai/conversations/${id}`)).statusCode).toBe(404);
    expect((await chat(theirs, { conversationId: id, message: "x" })).res.statusCode).toBe(404);
  });

  it("limits what can be sent, only the last messages go to the model, and a foreign warehouse is refused", async () => {
    const mgr = await as("Manager");
    expect((await chat(mgr, { message: "x".repeat(2001) })).res.statusCode).toBe(400);
    expect((await chat(mgr, { message: "   " })).res.statusCode).toBe(400);
    expect((await chat(mgr, { message: "hi", siteId: "00000000-0000-4000-8000-000000000000" })).res.statusCode).toBe(404);
    expect((await chat(mgr, { message: "hi", extra: true })).res.statusCode).toBe(400);
    const id = (await chat(mgr, { message: "m0" })).events[0].data.conversationId as string;
    for (let i = 1; i < 10; i++) await chat(mgr, { conversationId: id, message: `m${i}` });
    const seen = ctx.provider.calls[ctx.provider.calls.length - 1].messages;
    expect(seen.length).toBeLessThanOrEqual(14); // system + 12 history + the new message
    expect(seen[seen.length - 1].content).toBe("m9");
  });
});

describe("cost, limits and failures", () => {
  it("records tokens and an estimated cost for each answer, and shows an Admin the total", async () => {
    await chat(await as("Manager"), { message: "hi" });
    const u = (await ctx.db.query("SELECT model, input_tokens, output_tokens, cost_usd FROM ai_usage")).rows;
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ model: "llama-3.3-70b-versatile", input_tokens: 100, output_tokens: 20 });
    expect(Number(u[0].cost_usd)).toBeCloseTo((100 * 0.59 + 20 * 0.79) / 1e6, 8);
    const usage = (await call(await as("Admin"), "GET", "/ai/usage")).json();
    expect(usage.days[0]).toMatchObject({ messages: 1, inputTokens: 100, outputTokens: 20 });
    expect((await call(await as("Manager"), "GET", "/ai/usage")).statusCode).toBe(403);
  });

  it("stops at the company's daily allowance", async () => {
    await ctx.db.query("UPDATE tenant_ai_settings SET daily_token_budget = 100");
    const mgr = await as("Manager");
    expect((await chat(mgr, { message: "one" })).res.statusCode).toBe(200); // 120 tokens used
    const r = await chat(mgr, { message: "two" });
    expect(r.res.statusCode).toBe(429);
    expect(r.res.json().error).toBe("budget_exceeded");
    await ctx.db.query("UPDATE tenant_ai_settings SET daily_token_budget = 1000");
    expect((await chat(mgr, { message: "three" })).res.statusCode).toBe(200);
  });

  it("limits how fast one person can send messages", async () => {
    const { buildApp } = await import("../src/app.js");
    const app = buildApp(runtimeDb(), { aiProvider: ctx.provider, aiMessagesPerMinute: 2 });
    await app.ready();
    const { login } = await import("./helpers.js");
    const { cookie } = await login(app, ctx.world.users.Manager.email);
    const send = () => app.inject({ method: "POST", url: "/ai/chat", headers: { cookie }, payload: { message: "hi" } });
    expect((await send()).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(200);
    const third = await send();
    expect(third.statusCode).toBe(429);
    expect(third.headers["retry-after"]).toBeDefined();
    await app.close();
  });

  it("retries a busy provider, then succeeds; the person only sees the answer", async () => {
    let n = 0;
    ctx.script = () => (++n < 3 ? new ProviderError("busy", 429, true, 10) : text("Recovered"));
    const r = await chat(await as("Manager"), { message: "hi" });
    expect(r.events.find((e) => e.event === "delta")?.data.text).toBe("Recovered");
    expect(ctx.sleeps).toEqual([10, 10]);
  });

  it("gives up cleanly when the provider stays down, without leaking details or keys", async () => {
    ctx.script = () => new ProviderError("The AI service had a problem.", 500, true);
    const r = await chat(await as("Manager"), { message: "hi" });
    const err = r.events.find((e) => e.event === "error")!;
    expect(err.data).toMatchObject({ code: "provider_unavailable", message: "The AI service had a problem." });
    expect(JSON.stringify(r.events)).not.toMatch(/sk-|gsk_|Bearer/);
    expect(ctx.provider.calls).toHaveLength(3); // first try and two retries
    // The question is kept, there is no half answer.
    expect((await ctx.db.query("SELECT role FROM ai_messages")).rows).toEqual([{ role: "user" }]);
  });

  it("does not retry a refusal of the server's credentials", async () => {
    ctx.script = () => new ProviderError("The AI service refused the server's credentials.", 401, false);
    const r = await chat(await as("Manager"), { message: "hi" });
    expect(r.events.find((e) => e.event === "error")).toBeDefined();
    expect(ctx.provider.calls).toHaveLength(1);
  });

  it("stops after too many tool rounds", async () => {
    ctx.script = () => [{ type: "tool_calls", calls: [{ id: "x", name: "search_products", arguments: '{"query":"a"}' }] }];
    const r = await chat(await as("Manager"), { message: "loop" });
    expect(r.events.find((e) => e.event === "error")?.data.code).toBe("too_many_steps");
    expect(ctx.provider.calls.length).toBe(6);
  });
});

describe("the Groq adapter", () => {
  const sse = (...lines: unknown[]) => new Response(lines.map((l) => `data: ${typeof l === "string" ? l : JSON.stringify(l)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
  const collect = async (p: ReturnType<typeof createGroqProvider>) => { const out = []; for await (const e of p.chat({ model: "m", messages: [{ role: "user", content: "hi" }], tools: [], maxTokens: 10 })) out.push(e); return out; };

  it("streams text, assembles split tool calls and reads usage", async () => {
    const f = vi.fn(async () => sse(
      { choices: [{ delta: { content: "He" } }] }, { choices: [{ delta: { content: "llo" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_a", function: { name: "get_inven", arguments: '{"sku"' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "tory", arguments: ':"W-1"}' } }] } }] },
      { x_groq: { usage: { prompt_tokens: 7, completion_tokens: 3 } }, choices: [] }, "[DONE]"));
    const ev = await collect(createGroqProvider({ apiKey: "k", baseUrl: "http://x", fetch: f as never }));
    expect(ev).toEqual([{ type: "text", text: "He" }, { type: "text", text: "llo" }, { type: "tool_calls", calls: [{ id: "call_a", name: "get_inventory", arguments: '{"sku":"W-1"}' }] }, { type: "usage", input: 7, output: 3 }]);
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("http://x/chat/completions");
    expect(init.headers.authorization).toBe("Bearer k");
    expect(JSON.parse(init.body)).toMatchObject({ model: "m", stream: true });
  });

  it("turns HTTP failures into safe errors, marking which are worth retrying", async () => {
    const mk = (status: number, body: object = { error: { message: "secret org detail gsk_123" } }) => createGroqProvider({ apiKey: "k", fetch: (async () => new Response(JSON.stringify(body), { status, headers: { "retry-after": "2" } })) as never });
    const e429 = await collect(mk(429)).catch((e) => e as ProviderError);
    expect(e429).toMatchObject({ status: 429, retryable: true, retryAfterMs: 2000 });
    expect((e429 as Error).message).not.toMatch(/gsk_|secret/);
    expect(await collect(mk(500)).catch((e) => e)).toMatchObject({ retryable: true });
    expect(await collect(mk(401)).catch((e) => e)).toMatchObject({ retryable: false, status: 401 });
    expect(await collect(mk(400, { error: { code: "tool_use_failed", message: "bad" } })).catch((e) => e)).toMatchObject({ retryable: true });
    expect(await collect(mk(400)).catch((e) => e)).toMatchObject({ retryable: false });
    const net = createGroqProvider({ apiKey: "k", fetch: (async () => { throw new TypeError("fetch failed"); }) as never });
    expect(await collect(net).catch((e) => e)).toMatchObject({ retryable: true });
  });
});

it("works through the real tool loop (smoke)", async () => {
  await seedStock(ctx.db, ctx.world, { sku: "SKU-1024", name: "Blue widget", loc: "A-01", total: 25, reserved: 5 });
  ctx.script = callsThen([{ name: "get_inventory", args: { sku: "sku-1024" } }], "There are 20 available.");
  const r = await chat(await as("Manager"), { message: "How many SKU-1024 are available?" });
  expect(r.events.map((e) => e.event)).toEqual(["meta", "tool", "tool", "delta", "sources", "done"]);
  expect(toolResult().data?.totals).toMatchObject({ onHand: 25, reserved: 5, available: 20 });
  expect(r.events.find((e) => e.event === "sources")?.data.sources).toEqual([{ type: "product", label: "SKU-1024 · Blue widget", module: "products" }]);
});
