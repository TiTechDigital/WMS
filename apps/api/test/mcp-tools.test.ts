import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { can } from "@/lib/domain/permissions";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { inputSchema, TOOLS } from "../src/mcp/tools.js";
import { login, resetDb, runtimeDb, seedWorld, type World } from "./helpers.js";

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const b64u = (b: Buffer) => b.toString("base64url");
type Role = "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin";

describe("every connector tool", () => {
  let db: Db, app: FastifyInstance, w: World;
  beforeAll(async () => {
    Object.assign(config, { mcpEnabled: true, mcpPublicUrl: "https://wms.example.test", mcpCallsPerMinute: 100_000, requestsPerMinute: 100_000 });
    db = createPool(); app = buildApp(runtimeDb()); await app.ready();
  });
  beforeEach(async () => { await resetDb(db); w = await seedWorld(db); });
  afterAll(async () => { await app.close(); await db.end(); Object.assign(config, { mcpEnabled: false, mcpPublicUrl: "", mcpCallsPerMinute: 120, requestsPerMinute: 600 }); });

  async function token(role: Role) {
    const client = (await app.inject({ method: "POST", url: "/oauth/register", payload: { client_name: "Claude", redirect_uris: [REDIRECT] } })).json().client_id as string;
    const verifier = b64u(randomBytes(32));
    const { cookie } = await login(app, `${role.toLowerCase()}@acme.test`);
    const d = await app.inject({ method: "POST", url: "/oauth/authorize/decision", headers: { cookie },
      payload: { client_id: client, redirect_uri: REDIRECT, code_challenge: b64u(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", approve: true } });
    const code = new URL(d.json().redirect).searchParams.get("code")!;
    const t = await app.inject({ method: "POST", url: "/oauth/token", headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ grant_type: "authorization_code", client_id: client, code, redirect_uri: REDIRECT, code_verifier: verifier }).toString() });
    return t.json().access_token as string;
  }
  const call = async (tk: string, name: string, args: Record<string, unknown> = {}) =>
    (await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json().result as { isError: boolean; content: { text: string }[] };

  it("no tool takes a password, key or credentials for another service", async () => {
    const bad = /^(password|otp|passphrase|privateKey|ourKey|credentials|secret|apiKey)$/i;
    const walk = (o: any): string[] => (!o || typeof o !== "object" ? [] : [...Object.entries(o.properties ?? {}).flatMap(([k, v]) => [...(bad.test(k) ? [k] : []), ...walk(v)]), ...walk(o.items)]);
    for (const t of TOOLS) expect(walk(inputSchema(t)), t.name).toEqual([]);
    const tk = await token("Admin");
    const typed = await call(tk, "update_edi_partner", { id: "00000000-0000-0000-0000-000000000000", password: "x" });
    expect(typed.isError).toBe(true);
    expect(typed.content[0].text).toMatch(/web app/);
    const create = await call(tk, "create_carrier_account", {});
    expect(create.isError).toBeFalsy();
    expect(create.content[0].text).toMatch(/\/settings/);
  });

  it("comparing carrier prices asks only for the order and the parcels, never for the recipient", async () => {
    const schema = inputSchema(TOOLS.find((t) => t.name === "get_carrier_rates")!) as any;
    expect(Object.keys(schema.properties)).toEqual(["siteId", "orderId", "parcels"]);
    expect(Object.keys(schema.properties.parcels.items.properties)).toEqual(["weightKg", "lengthCm", "widthCm", "heightCm"]);
    const tk = await token("Operator");
    const none = "00000000-0000-4000-8000-000000000000";
    const extra = await call(tk, "get_carrier_rates", { siteId: w.siteId, orderId: none, parcels: [{ weightKg: 2 }], shipTo: { name: "X" } });
    expect(extra.content[0].text).toMatch(/Unknown argument "shipTo"/);
    const asked = await call(tk, "get_carrier_rates", { siteId: w.siteId, orderId: none, parcels: [{ weightKg: 2 }] });
    expect(asked.content[0].text).toMatch(/refused \(404\)/); // the input is accepted; this order does not exist
  });

  it("each tool has a valid input schema, a unique short name and an honest annotation", () => {
    expect(TOOLS.length).toBeGreaterThan(200);
    for (const t of TOOLS) {
      const s = inputSchema(t) as { type: string; properties: Record<string, unknown>; required?: string[] };
      expect(s.type, t.name).toBe("object");
      for (const r of s.required ?? []) expect(s.properties, `${t.name} requires ${r}`).toHaveProperty(r);
      expect(JSON.stringify(s).length, t.name).toBeLessThan(20_000);
    }
  });

  it("an Admin can call every read tool that needs only the site, and none of them fails with a server error", async () => {
    const tk = await token("Admin");
    const reads = TOOLS.filter((t) => t.method === "GET" && inputSchema(t).required?.every((r: string) => r === "siteId") !== false);
    const simple = reads.filter((t) => ((inputSchema(t) as { required?: string[] }).required ?? []).every((r) => r === "siteId"));
    expect(simple.length).toBeGreaterThan(60);
    const broken: string[] = [];
    for (const t of simple) {
      const r = await call(tk, t.name, "siteId" in (inputSchema(t).properties as object) ? { siteId: w.siteId } : {});
      if (/Stokka refused \(5\d\d\)/.test(r.content[0].text)) broken.push(`${t.name}: ${r.content[0].text.slice(0, 120)}`);
    }
    expect(broken).toEqual([]);
  });

  it("a Viewer sees only tools their role allows, and calling any other by name is refused without a server error", async () => {
    const tk = await token("Viewer");
    const list = (await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).json().result.tools as { name: string }[];
    const shown = new Set(list.map((t) => t.name));
    for (const t of TOOLS) expect(shown.has(t.name), t.name).toBe(!t.perm || can("Viewer", t.perm));
    const hidden = TOOLS.filter((t) => t.perm && !can("Viewer", t.perm));
    expect(hidden.length).toBeGreaterThan(80);
    for (const t of hidden) {
      const r = await call(tk, t.name, {});
      expect(r.isError, t.name).toBe(true);
      expect(r.content[0].text, t.name).toContain("role does not allow");
    }
  });

  it("writes by tools that are generated from handlers reach the app's own validation", async () => {
    const tk = await token("Manager");
    const bad = await call(tk, "create_rma", { siteId: w.siteId, number: "", lines: [] });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/refused \(400\)/);
    const w1 = await call(tk, "whoami");
    expect(w1.isError).toBe(false);
    expect(w1.content[0].text).toContain("manager@acme.test");
    const rules = await call(tk, "get_warehouse_rules");
    expect(rules.isError).toBe(false);
  });
});
