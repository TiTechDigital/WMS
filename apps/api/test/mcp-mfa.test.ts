import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { createSecretBox } from "../src/auth/secret-box.js";
import { totp } from "../src/auth/totp.js";
import { login, resetDb, runtimeDb, seedWorld, type World } from "./helpers.js";

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const b64u = (b: Buffer) => b.toString("base64url");

/** A person who uses two-step sign-in: approving a connector and the sensitive tools both need a recent code. */
describe("connector with two-step sign-in", () => {
  let db: Db, app: FastifyInstance, w: World;
  let clock = 1_700_000_000_000;
  const box = createSecretBox("c".repeat(64))!;
  beforeAll(async () => {
    Object.assign(config, { mcpEnabled: true, mcpPublicUrl: "https://wms.example.test", mfaEnabled: true });
    db = createPool(); app = buildApp(runtimeDb(), { mfa: { secretBox: box, now: () => clock } }); await app.ready();
  });
  beforeEach(async () => { await resetDb(db); w = await seedWorld(db); clock += 3_600_000; });
  afterAll(async () => { await app.close(); await db.end(); Object.assign(config, { mcpEnabled: false, mcpPublicUrl: "", mfaEnabled: false }); });

  const post = (url: string, cookie: string, payload: object) => app.inject({ method: "POST", url, headers: { cookie }, payload });
  async function adminWithMfa() {
    const { cookie } = await login(app, w.users.Admin.email);
    const start = (await post("/auth/mfa/enroll", cookie, {})).json();
    expect((await post("/auth/mfa/confirm", cookie, { code: totp(start.secret, clock) })).statusCode).toBe(200);
    return { cookie, secret: start.secret as string };
  }
  const ask = async () => {
    const client = (await app.inject({ method: "POST", url: "/oauth/register", payload: { client_name: "Claude", redirect_uris: [REDIRECT] } })).json().client_id as string;
    const verifier = b64u(randomBytes(32));
    return { client, verifier, q: { client_id: client, redirect_uri: REDIRECT, code_challenge: b64u(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", approve: true } };
  };
  const stale = () => db.query("UPDATE sessions SET mfa_verified_at = now() - interval '2 hours'");

  it("approving the connector needs a recent code, and a stale session is refused", async () => {
    const { cookie, secret } = await adminWithMfa();
    const a = await ask();
    expect((await post("/oauth/authorize/decision", cookie, a.q)).statusCode).toBe(200); // the code was proved a moment ago
    await stale();
    const refused = await post("/oauth/authorize/decision", cookie, a.q);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe("mfa_step_up_required");
    clock += 60_000;
    expect((await post("/auth/mfa/verify", cookie, { code: totp(secret, clock) })).statusCode).toBe(200);
    expect((await post("/oauth/authorize/decision", cookie, a.q)).statusCode).toBe(200);
    // saying no never needs a code
    await stale();
    const no = await post("/oauth/authorize/decision", cookie, { ...a.q, approve: false });
    expect(no.statusCode).toBe(200);
    expect(new URL(no.json().redirect).searchParams.get("error")).toBe("access_denied");
  });

  it("a sensitive tool says it needs a fresh code, and proving it in Stokka lets the connector go on", async () => {
    const { cookie, secret } = await adminWithMfa();
    const a = await ask();
    const code = new URL((await post("/oauth/authorize/decision", cookie, a.q)).json().redirect).searchParams.get("code")!;
    const tok = (await app.inject({ method: "POST", url: "/oauth/token", headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ grant_type: "authorization_code", client_id: a.client, code, redirect_uri: REDIRECT, code_verifier: a.verifier }).toString() })).json().access_token as string;
    const call = async (name: string, args: object) => (await app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tok}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json().result;
    expect((await call("create_api_key", { name: "fresh", scopes: ["products:read"] })).isError).toBe(false); // code still fresh
    await stale();
    const needs = await call("create_api_key", { name: "late", scopes: ["products:read"] });
    expect(needs.isError).toBe(true);
    expect(needs.content[0].text).toContain("fresh two-step code");
    expect((await db.query("SELECT 1 FROM api_keys WHERE name = 'late'")).rowCount).toBe(0);
    clock += 60_000;
    expect((await post("/auth/mfa/verify", cookie, { code: totp(secret, clock) })).statusCode).toBe(200); // the person proves it in Stokka
    const ok = await call("create_api_key", { name: "late", scopes: ["products:read"] });
    expect(ok.isError).toBe(false);
    expect((await db.query("SELECT 1 FROM api_keys WHERE name = 'late'")).rowCount).toBe(1);
    // a read never needs the code
    await stale();
    expect((await call("list_sites", {})).isError).toBe(false);
  });
});
