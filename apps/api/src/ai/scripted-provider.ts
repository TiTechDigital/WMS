import type { ChatRequest, LlmProvider, ProviderEvent } from "./types.js";

/**
 * A provider that follows a script instead of calling a model. Used by the automated tests and the browser tests
 * (AI_PROVIDER=mock), so the assistant's plumbing can be proven without a network or an API key.
 */
export type Step = (req: ChatRequest, turn: number) => ProviderEvent[] | Error;
export function createScriptedProvider(script: Step): LlmProvider & { calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  return {
    name: "scripted", configured: true, calls,
    async *chat(req) {
      calls.push(structuredClone({ ...req, signal: undefined }));
      const out = script(req, calls.length - 1);
      if (out instanceof Error) throw out;
      for (const e of out) yield e;
    },
  };
}

/** The browser-test model: looks the first word of the question up as a product, then answers from what the tool returned. */
export function createMockProvider(): LlmProvider {
  return createScriptedProvider((req) => {
    const last = req.messages[req.messages.length - 1];
    // Browser tests ask for a change with `propose-transfer {json}`; the stand-in turns it into the tool call a real model would make.
    const proposal = last.role === "user" ? /propose-transfer (\{.*\})\s*$/s.exec(last.content ?? "")?.[1] : undefined;
    if (proposal) return [{ type: "tool_calls", calls: [{ id: "call_p", name: "propose_transfer", arguments: proposal }] }, { type: "usage", input: 90, output: 20 }];
    if (last.role === "tool" && /awaiting_user_confirmation/.test(last.content ?? "")) return [{ type: "text", text: "I prepared the transfer. Please review it below." }, { type: "usage", input: 100, output: 15 }];
    if (last.role === "tool") {
      const n = (() => { try { return (JSON.parse(last.content ?? "{}") as { data?: { products?: unknown[] } }).data?.products?.length ?? 0; } catch { return 0; } })();
      return [{ type: "text", text: `I found ${n} matching product${n === 1 ? "" : "s"} in your catalogue.\n[[suggestion]]Check their stock levels before the next wave.[[/suggestion]]` }, { type: "usage", input: 120, output: 30 }];
    }
    const q = (last.content ?? "").split(/\s+/).find((w) => w.length > 2) ?? "a";
    return [{ type: "tool_calls", calls: [{ id: "call_1", name: "search_products", arguments: JSON.stringify({ query: q }) }] }, { type: "usage", input: 80, output: 10 }];
  });
}
