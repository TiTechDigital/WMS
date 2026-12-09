import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";
import { edgeSecretValid, parseEdgeSecrets, resolveEdge } from "../src/edge.js";
import { login, resetDb, seedWorld, runtimeDb } from "./helpers.js";

const S1 = "edge-secret-number-one-0123456789abcdef";
const S2 = "edge-secret-number-two-0123456789abcdef";
const PEER = "10.20.30.40";

describe("edge secret parsing and checking", () => {
  it("accepts none, one or two long distinct secrets", () => {
    expect(parseEdgeSecrets(undefined)).toEqual([]);
    expect(parseEdgeSecrets(S1)).toEqual([S1]);
    expect(parseEdgeSecrets(`${S1}, ${S2}`)).toEqual([S1, S2]);
  });
  it("refuses short, duplicated or too many secrets", () => {
    for (const bad of ["short", `${S1},${S1}`, `${S1},${S2},edge-secret-number-three-0123456789abcd`]) expect(() => parseEdgeSecrets(bad), bad).toThrow();
  });
  it("compares without being fooled by prefixes, case or whitespace", () => {
    expect(edgeSecretValid(S1, [S1])).toBe(true);
    for (const g of [S1.slice(0, -1), S1 + "x", S1.toUpperCase(), ` ${S1}`, "", undefined, 5, [S1]]) expect(edgeSecretValid(g, [S1])).toBe(false);
    expect(edgeSecretValid(S1, [])).toBe(false);
  });
  it("believes the supplied address only with a valid secret, and only if it is an IP", () => {
    expect(resolveEdge({ "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.7" }, PEER, [S1])).toEqual({ viaEdge: true, ip: "203.0.113.7" });
    expect(resolveEdge({ "x-stokka-edge": S1, "x-stokka-client-ip": "2001:db8::7" }, PEER, [S1]).ip).toBe("2001:db8::7");
    expect(resolveEdge({ "x-stokka-edge": S1, "x-stokka-client-ip": "not-an-ip; DROP" }, PEER, [S1])).toEqual({ viaEdge: true, ip: PEER });
    expect(resolveEdge({ "x-stokka-client-ip": "203.0.113.7" }, PEER, [S1])).toEqual({ viaEdge: false, ip: PEER });
    expect(resolveEdge({ "x-stokka-edge": "wrong".repeat(10), "x-stokka-client-ip": "203.0.113.7" }, PEER, [S1])).toEqual({ viaEdge: false, ip: PEER });
  });
});

/** The sign-in throttle (3 per address) is the observable result: it shows which address the API believed. */
async function setup(opts: { edgeSecrets?: string[]; edgeEnforce?: boolean }) {
  const db = createPool();
  const app = buildApp(runtimeDb(), { ...opts, loginsPerIp: 3 });
  await app.ready();
  const attempt = (headers: Record<string, string>, remoteAddress = PEER) =>
    app.inject({ method: "POST", url: "/auth/login", remoteAddress, headers, payload: { tenant: "nope", email: "a@b.test", password: "wrong-password-1" } });
  const burst = async (headers: (i: number) => Record<string, string>, n = 6, remoteAddress = PEER) => {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) codes.push((await attempt(headers(i), remoteAddress)).statusCode);
    return codes;
  };
  return { app, db, attempt, burst, close: async () => { await app.close(); await db.end(); } };
}

describe("rate limiting uses the validated address only", () => {
  const forged = ["x-forwarded-for", "true-client-ip", "x-real-ip", "x-stokka-client-ip", "cf-connecting-ip", "forwarded"];

  it.each(forged)("a forged %s cannot escape the throttle (no secret)", async (h) => {
    const t = await setup({ edgeSecrets: [S1] });
    const codes = await t.burst((i) => ({ [h]: h === "forwarded" ? `for=9.9.9.${i}` : `9.9.9.${i}` }));
    expect(codes.slice(3)).toEqual([429, 429, 429]); // all counted against the one TCP peer
    await t.close();
  });

  it("a forged header with a WRONG secret is ignored too", async () => {
    const t = await setup({ edgeSecrets: [S1] });
    const codes = await t.burst((i) => ({ "x-stokka-edge": "wrong-secret-".repeat(4), "x-stokka-client-ip": `9.9.9.${i}`, "x-forwarded-for": `8.8.8.${i}` }));
    expect(codes.slice(3)).toEqual([429, 429, 429]);
    await t.close();
  });

  it("with the valid secret each real client has its own allowance, and forged headers beside it are ignored", async () => {
    const t = await setup({ edgeSecrets: [S1] });
    const a = await t.burst((i) => ({ "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.1", "x-forwarded-for": `9.9.9.${i}` }));
    expect(a.slice(3)).toEqual([429, 429, 429]);
    const b = await t.attempt({ "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.2" });
    expect(b.statusCode).not.toBe(429);
    await t.close();
  });

  it("secret rotation: both the old and the new secret work while two are active, and a retired one stops", async () => {
    const both = await setup({ edgeSecrets: [S1, S2] });
    for (const s of [S1, S2]) expect((await both.attempt({ "x-stokka-edge": s, "x-stokka-client-ip": `203.0.113.${s === S1 ? 10 : 11}` })).statusCode).not.toBe(429);
    await both.close();
    const onlyNew = await setup({ edgeSecrets: [S2], edgeEnforce: true });
    expect((await onlyNew.attempt({ "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.10" })).json().error).toBe("edge_required");
    expect((await onlyNew.attempt({ "x-stokka-edge": S2, "x-stokka-client-ip": "203.0.113.10" })).statusCode).not.toBe(403);
    await onlyNew.close();
  });

  it("without any secret configured, forwarding headers are not trusted either (trust nothing by default)", async () => {
    const t = await setup({ edgeSecrets: [] });
    const codes = await t.burst((i) => ({ "x-forwarded-for": `9.9.9.${i}`, "x-stokka-client-ip": `9.9.8.${i}` }));
    expect(codes.slice(3)).toEqual([429, 429, 429]);
    await t.close();
  });
});

describe("direct access when the edge is enforced", () => {
  it("refuses protected routes without the secret, keeps health minimal, accepts the edge", async () => {
    const db = createPool();
    const app = buildApp(runtimeDb(), { edgeSecrets: [S1], edgeEnforce: true });
    await app.ready(); await resetDb(db);
    const w = await seedWorld(db);
    const direct = await app.inject({ method: "POST", url: "/auth/login", remoteAddress: PEER, payload: { tenant: "acme", email: w.users.Admin.email, password: "correct horse battery" } });
    expect(direct.statusCode).toBe(403);
    expect(direct.json().error).toBe("edge_required");
    expect((await app.inject({ method: "GET", url: "/sites", remoteAddress: PEER, headers: { "x-forwarded-for": "1.2.3.4" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/ping" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toEqual({ ok: true });
    const viaEdge = await app.inject({ method: "POST", url: "/auth/login", remoteAddress: PEER, headers: { "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.5" }, payload: { tenant: "acme", email: w.users.Admin.email, password: "correct horse battery" } });
    expect(viaEdge.statusCode).toBe(200);
    // the signed-in session works through the edge, and the same cookie without the secret does not
    const cookie = String(viaEdge.headers["set-cookie"]).split(";")[0];
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: { cookie, "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.5" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } })).statusCode).toBe(403);
    await app.close(); await db.end();
  });

  it("enforcement is off unless asked for, so a rollout can start with the secret only", async () => {
    const db = createPool();
    const app = buildApp(runtimeDb(), { edgeSecrets: [S1] });
    await app.ready();
    expect((await app.inject({ method: "GET", url: "/sites" })).statusCode).toBe(401); // reaches auth, not the edge check
    await app.close(); await db.end();
  });

  it("the admin diagnostic shows whether the secret verified and which address is used", async () => {
    const db = createPool();
    const app = buildApp(runtimeDb(), { edgeSecrets: [S1] });
    await app.ready(); await resetDb(db);
    const w = await seedWorld(db);
    const cookie = (await login(app, w.users.Admin.email)).cookie;
    const h = { cookie, "x-stokka-edge": S1, "x-stokka-client-ip": "203.0.113.77", "x-forwarded-for": "1.1.1.1" };
    const r = (await app.inject({ method: "GET", url: "/diagnostics/client-ip", headers: h, remoteAddress: PEER })).json();
    expect(r).toMatchObject({ resolvedIp: "203.0.113.77", viaEdge: true });
    const r2 = (await app.inject({ method: "GET", url: "/diagnostics/client-ip", headers: { cookie, "x-forwarded-for": "1.1.1.1" }, remoteAddress: PEER })).json();
    expect(r2).toMatchObject({ resolvedIp: PEER, viaEdge: false });
    expect(JSON.stringify(r)).not.toContain(S1);
    await app.close(); await db.end();
  });
});

describe("customers' systems and partners reach the open endpoints directly", () => {
  it("lets /v1 and the AS2 receiver through when direct access is otherwise refused, and still refuses the rest", async () => {
    const app = buildApp(runtimeDb(), { edgeSecrets: [S1], edgeEnforce: true });
    await app.ready();
    try {
      expect((await app.inject({ method: "GET", url: "/v1/openapi.json" })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/v1/me" })).statusCode).toBe(401); // reached the key check, not the edge check
      expect((await app.inject({ method: "POST", url: "/edi/as2", payload: "x" })).statusCode).toBe(400);
      expect((await app.inject({ method: "GET", url: "/sites" })).json().error).toBe("edge_required");
    } finally { await app.close(); }
  });
});
