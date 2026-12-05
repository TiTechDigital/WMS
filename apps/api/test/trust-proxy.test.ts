import { runtimeDb } from "./helpers.js";
import { describe, expect, it } from "vitest";
import { parseTrustProxy } from "../src/config.js";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";

describe("TRUST_PROXY parsing", () => {
  it("trusts nothing unless told", () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy("")).toBe(false);
    expect(parseTrustProxy("0")).toBe(false);
    expect(parseTrustProxy("false")).toBe(false);
  });
  it("takes a hop count or an explicit list, and refuses 'trust everything'", () => {
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("3")).toBe(3);
    expect(parseTrustProxy("10.0.0.0/8, fd00::/8")).toEqual(["10.0.0.0/8", "fd00::/8"]);
    for (const bad of ["true", "all", "*", "99", "evil.example.com", "1.2.3.4/abc;"]) expect(() => parseTrustProxy(bad), bad).toThrow();
  });
});

/** The limiter keys on req.ip, so what req.ip becomes under forged headers is what matters. */
async function ipSeenBy(trust: false | number | string[], headers: Record<string, string>, remoteAddress = "10.1.1.1") {
  const db = createPool();
  const app = buildApp(runtimeDb(), { trustProxy: trust });
  app.get("/__ip", async (req) => ({ ip: req.ip }));
  await app.ready();
  const r = await app.inject({ method: "GET", url: "/__ip", headers, remoteAddress });
  await app.close(); await db.end();
  return (r.json() as { ip: string }).ip;
}

describe("client address under forged X-Forwarded-For", () => {
  it("ignores the header completely when no proxy is trusted", async () => {
    expect(await ipSeenBy(false, { "x-forwarded-for": "6.6.6.6" })).toBe("10.1.1.1");
  });
  it("one trusted hop: a forged leftmost entry is ignored, the entry the proxy appended is used", async () => {
    // the attacker wrote 6.6.6.6; the one proxy we trust recorded the real caller, 203.0.113.9
    expect(await ipSeenBy(1, { "x-forwarded-for": "6.6.6.6, 203.0.113.9" })).toBe("203.0.113.9");
    expect(await ipSeenBy(1, { "x-forwarded-for": "7.7.7.7, 8.8.8.8, 203.0.113.9" })).toBe("203.0.113.9");
  });
  it("a caller that is not a listed proxy cannot make its header count", async () => {
    expect(await ipSeenBy(["10.9.0.0/16"], { "x-forwarded-for": "6.6.6.6" }, "198.51.100.4")).toBe("198.51.100.4");
    expect(await ipSeenBy(["10.9.0.0/16"], { "x-forwarded-for": "203.0.113.9" }, "10.9.4.4")).toBe("203.0.113.9");
  });
  it("rotating forged values does not escape the sign-in throttle", async () => {
    const db = createPool();
    const app = buildApp(runtimeDb(), { trustProxy: 1, loginsPerIp: 3 });
    await app.ready();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await app.inject({ method: "POST", url: "/auth/login", remoteAddress: "10.1.1.1", headers: { "x-forwarded-for": `9.9.9.${i}, 203.0.113.50` }, payload: { tenant: "nope", email: "a@b.test", password: "wrong-password-1" } });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 3).every((c) => c !== 429)).toBe(true);
    expect(codes.slice(3)).toEqual([429, 429, 429]);
    // a different real caller (another entry appended by the proxy) has its own allowance
    const other = await app.inject({ method: "POST", url: "/auth/login", remoteAddress: "10.1.1.1", headers: { "x-forwarded-for": "9.9.9.0, 203.0.113.51" }, payload: { tenant: "nope", email: "a@b.test", password: "wrong-password-1" } });
    expect(other.statusCode).not.toBe(429);
    await app.close(); await db.end();
  });
  it("shows why 'trust everything' was unsafe: the leftmost entry is attacker-chosen", async () => {
    const db = createPool();
    const app = buildApp(runtimeDb(), { trustProxy: true as unknown as number, loginsPerIp: 3 });
    await app.ready();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await app.inject({ method: "POST", url: "/auth/login", remoteAddress: "10.1.1.1", headers: { "x-forwarded-for": `9.9.9.${i}` }, payload: { tenant: "nope", email: "a@b.test", password: "wrong-password-1" } })).statusCode);
    expect(codes.includes(429)).toBe(false); // every request looked like a new caller: the throttle never engaged
    await app.close(); await db.end();
  });
});
