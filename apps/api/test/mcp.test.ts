import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { login, resetDb, runtimeDb, seedWorld, type World } from "./helpers.js";

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const b64u = (b: Buffer) => b.toString("base64url");

describe("Stokka MCP connector", () => {
  let db: Db, app: FastifyInstance, w: World;
  beforeAll(async () => {
    Object.assign(config, { mcpEnabled: true, mcpPublicUrl: "https://wms.example.test" });
    db = createPool();
    app = buildApp(runtimeDb());
    await app.ready();
  });
  beforeEach(async () => { await resetDb(db); w = await seedWorld(db); });
  afterAll(async () => { await app.close(); await db.end(); Object.assign(config, { mcpEnabled: false, mcpPublicUrl: "" }); });

  async function register(redirect = REDIRECT) {
    return app.inject({ method: "POST", url: "/oauth/register", payload: { client_name: "Claude", redirect_uris: [redirect] } });
  }
  /** The whole sign-in as the connector does it: register, approve in the browser as `role`, exchange the code. */
  async function connect(role: "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin" = "Manager") {
    const client = (await register()).json().client_id as string;
    const verifier = b64u(randomBytes(32));
    const challenge = b64u(createHash("sha256").update(verifier).digest());
    const { cookie } = await login(app, `${role.toLowerCase()}@acme.test`);
    const q = { client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "xyz" };
    const decision = await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie }, payload: { ...q, approve: true } });
    expect(decision.statusCode).toBe(200);
    const code = new URL(decision.json().redirect).searchParams.get("code")!;
    const tok = await app.inject({ method: "POST", url: "/oauth/token", headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ grant_type: "authorization_code", client_id: client, code, redirect_uri: REDIRECT, code_verifier: verifier }).toString() });
    return { client, verifier, code, tok, cookie, q, token: tok.json().access_token as string, refresh: tok.json().refresh_token as string };
  }
  const rpc = (token: string, method: string, params?: unknown, id: number | null = 1) =>
    app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}` }, payload: { jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params } });
  const call = async (token: string, name: string, args: Record<string, unknown> = {}) => (await rpc(token, "tools/call", { name, arguments: args })).json().result;

  it("accepts the long state value ChatGPT sends (hundreds of characters) and returns it unchanged", async () => {
    const client = (await register()).json().client_id as string;
    const challenge = b64u(createHash("sha256").update(b64u(randomBytes(32))).digest());
    const { cookie } = await login(app, "manager@acme.test");
    const state = "openai_platform_oauth_relay__" + "a".repeat(740);
    const q = { client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state };
    const info = await app.inject({ method: "GET", url: "/oauth/authorize/info", headers: { cookie }, query: q });
    expect(info.statusCode).toBe(200);
    const decision = await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie }, payload: { ...q, approve: true } });
    expect(decision.statusCode).toBe(200);
    expect(new URL(decision.json().redirect).searchParams.get("state")).toBe(state);
  });

  it("connects a hosted app again when its registration was lost, and only on approval", async () => {
    const REVIEW = "https://chatgpt.com/connector/oauth/YE4CjKwAMym_";
    const id = "stk_" + b64u(randomBytes(18));
    const verifier = b64u(randomBytes(32));
    const { cookie } = await login(app, "manager@acme.test");
    const q = { client_id: id, redirect_uri: REVIEW, code_challenge: b64u(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", state: "s" };
    const ask = (over: Record<string, string> = {}) => app.inject({ method: "GET", url: "/oauth/authorize/info", headers: { cookie }, query: { ...q, ...over } });
    const decide = (approve: boolean, over: Record<string, string> = {}) => app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie }, payload: { ...q, ...over, approve } });
    const known = async () => (await db.query("SELECT client_name, redirect_uris FROM oauth_clients WHERE client_id = $1", [id])).rows;

    expect((await ask()).json()).toMatchObject({ clientName: "ChatGPT", redirectHost: "chatgpt.com" });
    expect((await decide(false)).statusCode).toBe(200);
    expect(await known()).toEqual([]); // looking and refusing write nothing

    const [one, two] = await Promise.all([decide(true), decide(true)]);
    expect([one.statusCode, two.statusCode]).toEqual([200, 200]);
    expect(await known()).toEqual([{ client_name: "ChatGPT", redirect_uris: [REVIEW] }]);
    const code = new URL(one.json().redirect).searchParams.get("code")!;
    const tok = await app.inject({ method: "POST", url: "/oauth/token", headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ grant_type: "authorization_code", client_id: id, code, redirect_uri: REVIEW, code_verifier: verifier }).toString() });
    expect(tok.statusCode).toBe(200);
    expect((await rpc(tok.json().access_token, "tools/list")).json().result.tools.length).toBeGreaterThan(10);

    // once written, the id belongs to that address
    expect((await ask({ redirect_uri: "https://chatgpt.com/connector/oauth/another" })).statusCode).toBe(400);
    // an id we never issue, a host that is not listed and a program on the person's computer are still refused
    const refused: Record<string, string>[] = [{ client_id: "someone-else" }, { client_id: "stk_short" }, { client_id: "stk_" + b64u(randomBytes(18)), redirect_uri: "https://evil.example/cb" }, { client_id: "stk_" + b64u(randomBytes(18)), redirect_uri: "http://127.0.0.1:5000/callback" }];
    for (const over of refused) {
      expect((await ask(over)).statusCode).toBe(400);
      expect((await decide(true, over)).statusCode).toBe(400);
    }
  });

  it("publishes discovery documents that point at the connector", async () => {
    const pr = (await app.inject({ method: "GET", url: "/.well-known/oauth-protected-resource" })).json();
    expect(pr.resource).toBe("https://wms.example.test/mcp");
    const as = (await app.inject({ method: "GET", url: "/.well-known/oauth-authorization-server" })).json();
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.token_endpoint).toBe("https://wms.example.test/oauth/token");
  });

  it("answers 401 with the resource hint when no token is given, and refuses an ordinary browser session as a bearer", async () => {
    const r = await app.inject({ method: "POST", url: "/mcp", payload: { jsonrpc: "2.0", id: 1, method: "ping" } });
    expect(r.statusCode).toBe(401);
    expect(String(r.headers["www-authenticate"])).toContain('resource_metadata="https://wms.example.test/.well-known/oauth-protected-resource"');
    const { cookie } = await login(app, "manager@acme.test");
    const sessionToken = cookie.split("=")[1];
    expect((await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${sessionToken}` }, payload: { jsonrpc: "2.0", id: 1, method: "ping" } })).statusCode).toBe(401);
  });

  it("registers only allow-listed return addresses", async () => {
    expect((await register()).statusCode).toBe(201);
    expect((await register("http://localhost:3118/callback")).statusCode).toBe(201);
    for (const bad of ["https://evil.example/cb", "http://claude.ai/cb", "https://claude.ai.evil.example/cb", "javascript:alert(1)"]) expect((await register(bad)).statusCode, bad).toBe(400);
  });

  it("signs in with PKCE and answers initialize and tools/list", async () => {
    const c = await connect();
    expect(c.tok.statusCode).toBe(200);
    expect(c.tok.json().token_type).toBe("Bearer");
    const init = (await rpc(c.token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } })).json();
    expect(init.result.serverInfo.name).toBe("stokka-wms");
    expect(init.result.protocolVersion).toBe("2025-06-18");
    const list = (await rpc(c.token, "tools/list")).json().result.tools as { name: string; annotations: Record<string, unknown>; inputSchema: { type: string } }[];
    expect(list.length).toBeGreaterThan(5);
    for (const t of list) {
      expect(t.name.length).toBeLessThanOrEqual(64);
      expect(t.inputSchema.type).toBe("object");
      expect(t.annotations.readOnlyHint === true || t.annotations.destructiveHint === true, t.name).toBe(true);
      expect(typeof t.annotations.readOnlyHint, t.name).toBe("boolean");
      expect(typeof t.annotations.destructiveHint, t.name).toBe("boolean");
      expect(typeof t.annotations.openWorldHint, t.name).toBe("boolean");
    }
  });

  it("refuses a code that is replayed, a wrong verifier and a wrong client", async () => {
    const c = await connect();
    const form = (o: Record<string, string>) => ({ method: "POST" as const, url: "/oauth/token", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(o).toString() });
    const again = await app.inject(form({ grant_type: "authorization_code", client_id: c.client, code: c.code, redirect_uri: REDIRECT, code_verifier: c.verifier }));
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe("invalid_grant");
    // a fresh code with a wrong verifier
    const d = await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie: c.cookie }, payload: { ...c.q, approve: true } });
    const code2 = new URL(d.json().redirect).searchParams.get("code")!;
    const bad = await app.inject(form({ grant_type: "authorization_code", client_id: c.client, code: code2, redirect_uri: REDIRECT, code_verifier: b64u(randomBytes(32)) }));
    expect(bad.json().error).toBe("invalid_grant");
    const d2 = await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie: c.cookie }, payload: { ...c.q, approve: true } });
    const code3 = new URL(d2.json().redirect).searchParams.get("code")!;
    const otherClient = (await register()).json().client_id as string;
    const wrong = await app.inject(form({ grant_type: "authorization_code", client_id: otherClient, code: code3, redirect_uri: REDIRECT, code_verifier: c.verifier }));
    expect(wrong.json().error).toBe("invalid_grant");
  });

  it("approval needs a signed-in person and a registered return address", async () => {
    const c = (await register()).json().client_id as string;
    const q = { client_id: c, redirect_uri: REDIRECT, code_challenge: "A".repeat(43), code_challenge_method: "S256" };
    expect((await app.inject({ method: "POST", url: "/oauth/authorize/decision", payload: { ...q, approve: true } })).statusCode).toBe(401);
    const { cookie } = await login(app, "manager@acme.test");
    expect((await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie }, payload: { ...q, redirect_uri: "https://claude.ai/other", approve: true } })).statusCode).toBe(400);
    const denied = await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie }, payload: { ...q, approve: false } });
    expect(new URL(denied.json().redirect).searchParams.get("error")).toBe("access_denied");
  });

  it("rotates refresh tokens and ends the family when one is reused", async () => {
    const c = await connect();
    const form = (rt: string) => ({ method: "POST" as const, url: "/oauth/token", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ grant_type: "refresh_token", client_id: c.client, refresh_token: rt }).toString() });
    const next = await app.inject(form(c.refresh));
    expect(next.statusCode).toBe(200);
    expect(next.json().refresh_token).not.toBe(c.refresh);
    expect((await rpc(next.json().access_token, "ping")).statusCode).toBe(200);
    // the old one is replayed: everything of that family and its sessions end
    expect((await app.inject(form(c.refresh))).statusCode).toBe(400);
    expect((await rpc(next.json().access_token, "ping")).statusCode).toBe(401);
    expect((await app.inject(form(next.json().refresh_token))).statusCode).toBe(400);
  });

  it("runs a read tool with the person's own rights and filters tools by role", async () => {
    const m = await connect("Manager");
    const sites = await call(m.token, "list_sites");
    expect(sites.isError).toBe(false);
    expect(sites.content[0].text).toContain("ATL");
    const inv = await call(m.token, "get_inventory", { siteId: w.siteId });
    expect(inv.isError).toBe(false);
    const names = (t: string) => rpc(t, "tools/list").then((r) => (r.json().result.tools as { name: string }[]).map((x) => x.name));
    const viewer = await connect("Viewer");
    expect(await names(viewer.token)).toContain("get_inventory");
    expect(await names(viewer.token)).not.toContain("create_product");
    expect(await names(m.token)).toContain("create_product");
  });

  it("a change goes through the same route, checks and audit as in the app, and a lower role cannot do it", async () => {
    const m = await connect("Manager");
    const made = await call(m.token, "create_product", { sku: "mcp-1", name: "From Claude" });
    expect(made.isError).toBe(false);
    expect(made.content[0].text).toContain("MCP-1");
    const log = (await db.query("SELECT action, entity FROM audit_log WHERE action IN ('product.created','mcp.tool') ORDER BY id")).rows;
    expect(log.map((r) => r.action)).toEqual(["product.created", "mcp.tool"]);
    // a Viewer is refused even if they call the tool by name
    const v = await connect("Viewer");
    const refused = await call(v.token, "create_product", { sku: "mcp-2", name: "Nope" });
    expect(refused.isError).toBe(true);
    expect((await db.query("SELECT 1 FROM products WHERE sku = 'MCP-2'")).rowCount).toBe(0);
  });

  it("validates arguments and reports the app's own error text", async () => {
    const m = await connect("Manager");
    expect((await call(m.token, "get_inventory", {})).isError).toBe(true);
    expect((await call(m.token, "get_inventory", { siteId: w.siteId, extra: 1 })).content[0].text).toContain("Unknown argument");
    const bad = await call(m.token, "create_product", { sku: "", name: "x" });
    expect(bad.isError).toBe(true);
    expect((await rpc(m.token, "tools/call", { name: "nope", arguments: {} })).json().error.code).toBe(-32602);
  });

  it("keeps companies apart: a token only ever sees its own company", async () => {
    const m = await connect("Manager");
    const other = await seedWorld(db, "beta");
    const r = await call(m.token, "get_inventory", { siteId: other.siteId });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/404|not found/i);
  });

  it("stops working at once when the person is switched off or loses their role", async () => {
    const m = await connect("Manager");
    expect((await rpc(m.token, "ping")).statusCode).toBe(200);
    await db.query("UPDATE users SET active = false WHERE id = $1", [w.users.Manager.id]);
    expect((await rpc(m.token, "ping")).statusCode).toBe(401);
  });

  it("a connector token is not a browser session: it is ignored on every route except /mcp", async () => {
    const m = await connect("Manager");
    expect(m.token.startsWith("stko.")).toBe(true);
    for (const url of ["/auth/me", "/sites", "/users"]) {
      expect((await app.inject({ method: "GET", url, headers: { cookie: `${config.cookieName}=${m.token}` } })).statusCode, url).toBe(401);
      expect((await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${m.token}` } })).statusCode, url).toBe(401);
    }
    expect((await rpc(m.token, "ping")).statusCode).toBe(200);
    // the in-process marker cannot be guessed from outside
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: { cookie: `${config.cookieName}=${m.token}`, "x-internal-mcp": "guess" } })).statusCode).toBe(401);
  });

  it("registering clients is throttled per address, separately from sign-ins", async () => {
    const before = config.mcpRegistrationsPer10Min;
    config.mcpRegistrationsPer10Min = 3;
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await register()).statusCode);
      expect(codes).toEqual([201, 201, 201, 429, 429]);
      expect((await login(app, "manager@acme.test")).res.statusCode).toBe(200); // sign-in is not affected
    } finally { config.mcpRegistrationsPer10Min = before; }
  });

  it("notifications get no body, GET and DELETE are not offered, and the connector is invisible when switched off", async () => {
    const m = await connect("Manager");
    expect((await rpc(m.token, "notifications/initialized", undefined, null)).statusCode).toBe(202);
    expect((await app.inject({ method: "GET", url: "/mcp", headers: { authorization: `Bearer ${m.token}` } })).statusCode).toBe(405);
    config.mcpEnabled = false;
    const off = buildApp(runtimeDb());
    await off.ready();
    expect((await off.inject({ method: "POST", url: "/mcp", payload: {} })).statusCode).toBe(404);
    expect((await off.inject({ method: "GET", url: "/.well-known/oauth-authorization-server" })).statusCode).toBe(404);
    await off.close();
    config.mcpEnabled = true;
  });
});
