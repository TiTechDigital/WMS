import { config } from "../config.js";
import { ProviderError, type ChatMessage, type ChatRequest, type LlmProvider, type ProviderEvent, type ToolCall } from "./types.js";

type Fetch = typeof fetch;

/** Groq speaks the OpenAI chat-completions protocol, including streamed tool calls. */
export function createGroqProvider(opts: { apiKey?: string; baseUrl?: string; fetch?: Fetch; timeoutMs?: number } = {}): LlmProvider {
  const apiKey = opts.apiKey ?? config.groqApiKey;
  const baseUrl = opts.baseUrl ?? config.groqBaseUrl;
  const doFetch: Fetch = opts.fetch ?? ((...a) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 60_000;

  const wire = (m: ChatMessage) =>
    m.role === "assistant" && m.tool_calls?.length
      ? { role: "assistant", content: m.content, tool_calls: m.tool_calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })) }
      : m.role === "tool" ? { role: "tool", tool_call_id: m.tool_call_id, content: m.content ?? "" }
      : { role: m.role, content: m.content ?? "" };

  async function* chat(req: ChatRequest): AsyncGenerator<ProviderEvent> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}/chat/completions`, {
        method: "POST", signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: req.model, stream: true, temperature: 0.2, max_completion_tokens: req.maxTokens,
          messages: req.messages.map(wire),
          ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: "auto" } : {}),
        }),
      });
    } catch (e) {
      throw new ProviderError(`The AI service could not be reached (${(e as Error).name === "TimeoutError" ? "timed out" : "network error"}).`, 0, true);
    }
    if (!res.ok) {
      let detail = "", code = "";
      try { const j = (await res.json()) as { error?: { message?: string; code?: string } }; detail = j.error?.message ?? ""; code = j.error?.code ?? ""; } catch { /* no body */ }
      const ra = Number(res.headers.get("retry-after"));
      // 429 and 5xx are worth retrying; a malformed tool call from the model (tool_use_failed) usually works on a second try.
      const retryable = res.status === 429 || res.status >= 500 || code === "tool_use_failed";
      // Never echo the provider's message: it can name keys, orgs or limits. The status is enough for the person.
      void detail;
      throw new ProviderError(res.status === 401 || res.status === 403 ? "The AI service refused the server's credentials." : res.status === 429 ? "The AI service is busy. Try again in a moment." : "The AI service had a problem.", res.status, retryable, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
    }
    if (!res.body) throw new ProviderError("The AI service sent an empty answer.", 502, true);

    const calls = new Map<number, ToolCall>();
    let usage: { input: number; output: number } | null = null;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let j: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } }; error?: unknown };
          try { j = JSON.parse(data); } catch { continue; }
          if (j.error) throw new ProviderError("The AI service stopped part-way.", 502, false);
          const d = j.choices?.[0]?.delta;
          if (d?.content) yield { type: "text", text: d.content };
          for (const tc of d?.tool_calls ?? []) {
            const i = tc.index ?? 0;
            const cur = calls.get(i) ?? { id: "", name: "", arguments: "" };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.arguments += tc.function.arguments;
            calls.set(i, cur);
          }
          const u = j.usage ?? j.x_groq?.usage;
          if (u) usage = { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0 };
        }
      }
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError("The AI answer was cut off.", 0, false);
    }
    if (calls.size) yield { type: "tool_calls", calls: [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => ({ ...c, id: c.id || `call_${i}` })) };
    if (usage) yield { type: "usage", ...usage };
  }

  return { name: "groq", configured: apiKey.length > 0, chat };
}
