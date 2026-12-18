/**
 * The Stokka MCP endpoint (Streamable HTTP, JSON answers). Claude calls POST /mcp with a bearer access token from oauth.ts.
 * A tool call is run by calling the app's own route in-process with that person's session, so everything the app enforces applies.
 */
import type { FastifyInstance } from "fastify";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { hitShared } from "../rate-limit-shared.js";
import { can } from "@/lib/domain/permissions";
import { annotations, inputSchema, toolByName, toolDescription, HIDDEN_FROM_CHATGPT, isChatGptClient, SECRET_FIELDS, WEB_APP_ONLY, TOOLS, type ToolDef } from "./tools.js";
import type { Db } from "../db.js";
import { HttpError } from "../errors.js";

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_RESULT_CHARS = 60_000;
const INSTRUCTIONS = "Stokka WMS: warehouse management for one company. Each tool acts as the signed-in person, with their Stokka role and company.";

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], isError });

export interface McpOptions { innerSecret: string }

export function mcpRoutes(app: FastifyInstance, db: Db, opts: McpOptions) {
  const unauthorized = (reply: import("fastify").FastifyReply) =>
    reply.code(401).header("www-authenticate", `Bearer resource_metadata="${config.mcpPublicUrl}/.well-known/oauth-protected-resource"`).send({ error: "unauthorized", message: "Sign in to Stokka from the connector." });

  /** The tools this person's role may use. */
  const visible = (role: Parameters<typeof can>[0], chatgpt = false) => TOOLS.filter((t) => (!t.perm || can(role, t.perm)) && !(chatgpt && HIDDEN_FROM_CHATGPT.has(t.name)));

  async function callTool(req: import("fastify").FastifyRequest, t: ToolDef, args: Record<string, unknown>) {
    const u = req.auth!;
    if (t.perm && !can(u.role, t.perm)) return text("Your Stokka role does not allow this action.", true);
    const webApp = `${config.appUrl}/settings`;
    if (WEB_APP_ONLY.has(t.name)) return text(`This connection needs a password or key for the other service, and those are never entered here. Open ${webApp} in the Stokka web app, choose the integration and add it there. After that, Claude can list, test and update it.`);
    const typedSecret = (o: unknown): boolean => Boolean(o) && typeof o === "object" && !Array.isArray(o) && Object.entries(o as Record<string, unknown>).some(([k, v]) => SECRET_FIELDS.has(k) || (k === "body" && typedSecret(v)));
    if (typedSecret(args)) return text(`Passwords and keys are never accepted through the connector. Enter them in the Stokka web app: ${webApp}`, true);
    let url = t.path;
    const query = new URLSearchParams();
    const body: Record<string, unknown> = {};
    if (t.auto) {
      // a tool generated from the route handler: path values, then query fields, then body fields, by the handler's own schema
      const a = t.auto;
      for (const p of a.pathParams) {
        if (args[p] === undefined || args[p] === null || args[p] === "") return text(`The argument "${p}" is required.`, true);
        url = url.replace(`:${p}`, encodeURIComponent(String(args[p])));
      }
      const need = [...(a.query?.required ?? []), ...(a.body?.required ?? [])];
      for (const n of need) if (args[n] === undefined) return text(`The argument "${n}" is required.`, true);
      for (const [k, v] of Object.entries(args)) {
        if (a.pathParams.includes(k) || v === undefined) continue;
        if (a.query && k in a.query.properties) { if (v !== null) query.set(k, typeof v === "object" ? JSON.stringify(v) : String(v)); }
        else if (a.body && k in a.body.properties) body[k] = v;
        else if (k === "body" && a.bodyUnparsed && v && typeof v === "object" && !Array.isArray(v)) Object.assign(body, v);
        else return text(`Unknown argument "${k}".`, true);
      }
    }
    const params = t.auto ? {} : (t.params ?? {});
    if (!t.auto) for (const k of Object.keys(args)) if (!(k in params)) return text(`Unknown argument "${k}".`, true);
    for (const [name, p] of Object.entries(params)) {
      const v = args[name];
      if (v === undefined || v === null) {
        if (p.required) return text(`The argument "${name}" is required.`, true);
        if (p.in === "body" && v === null && name in args) body[name] = null;
        continue;
      }
      if (p.in === "path") url = url.replace(`:${name}`, encodeURIComponent(String(v)));
      else if (p.in === "query") query.set(name, String(v));
      else body[name] = v;
    }
    if (query.size) url += `?${query}`;
    const hasBody = t.method !== "GET" && t.method !== "DELETE";
    const token = req.headers.authorization!.slice(7).trim();
    const r = await app.inject({
      method: t.method, url,
      headers: { cookie: `${config.cookieName}=${token}`, "x-internal-mcp": opts.innerSecret, "user-agent": "stokka-mcp", ...(hasBody ? { "content-type": "application/json" } : {}) },
      ...(hasBody ? { payload: JSON.stringify(body) } : {}),
    });
    const write = t.method !== "GET";
    if (write) await audit(db, { tenantId: u.tenantId, userId: u.id, action: "mcp.tool", entity: t.name, details: { status: r.statusCode } }).catch(() => undefined);
    let out = r.body;
    if (out.length > MAX_RESULT_CHARS) out = out.slice(0, MAX_RESULT_CHARS) + `\n[Truncated: the answer was longer than ${MAX_RESULT_CHARS} characters. Ask for a narrower view (filters, a smaller limit).]`;
    if (r.statusCode >= 400) {
      let msg = out;
      try { const j = JSON.parse(r.body) as { error?: string; message?: string; issues?: { path: string; message: string }[] }; msg = [j.message, ...(j.issues ?? []).map((i) => `${i.path}: ${i.message}`)].filter(Boolean).join(" · ") || out; if (j.error === "mfa_step_up_required") msg = "This action needs a fresh two-step code. Open Stokka, confirm with your code there, then try again."; } catch { /* keep the raw text */ }
      return text(`Stokka refused (${r.statusCode}): ${msg}`, true);
    }
    return text(out || "Done.");
  }

  async function handle(req: import("fastify").FastifyRequest, m: Rpc, chatgpt = false) {
    const id = m.id;
    switch (m.method) {
      case "initialize": {
        const asked = String(m.params?.protocolVersion ?? "");
        return ok(id, { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "stokka-wms", title: "Stokka WMS", version: "1.0.0" }, instructions: INSTRUCTIONS });
      }
      case "ping": return ok(id, {});
      case "tools/list":
        return ok(id, { tools: visible(req.auth!.role, chatgpt).map((t) => ({ name: t.name, title: t.title, description: toolDescription(t), inputSchema: inputSchema(t), annotations: annotations(t) })) });
      case "tools/call": {
        const name = String(m.params?.name ?? "");
        const t = toolByName(name);
        if (!t || (chatgpt && HIDDEN_FROM_CHATGPT.has(name))) return fail(id, -32602, `Unknown tool "${name}".`);
        const wait = await hitShared(db, `mcp:${req.auth!.id}`, config.mcpCallsPerMinute, 60_000);
        if (wait) return ok(id, text(`Too many calls. Wait ${wait} seconds and try again.`, true));
        const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
        if (typeof args !== "object" || Array.isArray(args)) return fail(id, -32602, "arguments must be an object.");
        return ok(id, await callTool(req, t, args));
      }
      default:
        return fail(id, -32601, `Method not found: ${m.method}`);
    }
  }

  app.post("/mcp", async (req, reply) => {
    if (!config.mcpEnabled) throw new HttpError(404, "not_found", "Not found.");
    const auth = req.headers.authorization;
    if (!auth?.startsWith("Bearer ") || !req.auth) return unauthorized(reply);
    // Only a session opened through the connector's sign-in may use this door; an ordinary browser session is not accepted here.
    const via = (await db.query("SELECT oauth_client_id FROM sessions WHERE id = $1", [req.auth.sessionId])).rows[0]?.oauth_client_id;
    if (!via) return unauthorized(reply);
    const client = (await db.query("SELECT * FROM oauth_client_get($1)", [via])).rows[0] as { redirect_uris?: string[] } | undefined;
    const chatgpt = isChatGptClient(client?.redirect_uris ?? []);
    if (req.auth.portalCustomer) throw new HttpError(403, "portal_only", "This login is for the customer portal only.");
    const body = req.body as Rpc | Rpc[] | undefined;
    if (!body || typeof body !== "object") return reply.code(400).send(fail(null, -32600, "Invalid request."));
    const msgs = Array.isArray(body) ? body : [body];
    const out: unknown[] = [];
    for (const m of msgs) {
      if (m.id === undefined || m.id === null) { continue; } // a notification (for example notifications/initialized): nothing to answer
      out.push(await handle(req, m, chatgpt));
    }
    if (!out.length) return reply.code(202).send();
    return reply.header("cache-control", "no-store").send(Array.isArray(body) ? out : out[0]);
  });
  // No server-initiated stream and no session to end.
  app.get("/mcp", async (_req, reply) => reply.code(405).header("allow", "POST").send({ error: "method_not_allowed", message: "Use POST." }));
  app.delete("/mcp", async (_req, reply) => reply.code(405).header("allow", "POST").send({ error: "method_not_allowed", message: "Use POST." }));
}
