/** Provider-neutral shapes. Every model provider is adapted to these, so the rest of the assistant never depends on one vendor. */
export interface ToolCall { id: string; name: string; arguments: string }
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }

export type ProviderEvent =
  | { type: "text"; text: string }
  | { type: "tool_calls"; calls: ToolCall[] }
  | { type: "usage"; input: number; output: number };

export interface ChatRequest { model: string; messages: ChatMessage[]; tools: ToolSpec[]; maxTokens: number; signal?: AbortSignal }

export interface LlmProvider {
  readonly name: string;
  /** Whether the provider can be used at all (for example, an API key is set). */
  readonly configured: boolean;
  chat(req: ChatRequest): AsyncIterable<ProviderEvent>;
}

export class ProviderError extends Error {
  constructor(message: string, public status: number, public retryable: boolean, public retryAfterMs?: number) { super(message); this.name = "ProviderError"; }
}
