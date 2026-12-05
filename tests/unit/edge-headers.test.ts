import { describe, expect, it } from "vitest";
import { edgeHeaders } from "@/middleware";

const S = "edge-secret-number-one-0123456789abcdef";
const attacker = new Headers({
  "x-forwarded-for": "6.6.6.6", "true-client-ip": "6.6.6.7", "x-real-ip": "6.6.6.8", "x-stokka-client-ip": "6.6.6.9", "x-stokka-edge": "guess", "cf-connecting-ip": "6.6.6.10", forwarded: "for=6.6.6.11",
  cookie: "wms_session=abc", "content-type": "application/json", "x-locale": "it",
});

describe("edge middleware headers", () => {
  it("removes every forwarding header a caller sent and keeps the rest", () => {
    const h = edgeHeaders(attacker, undefined);
    for (const k of ["x-forwarded-for", "true-client-ip", "x-real-ip", "x-stokka-client-ip", "x-stokka-edge", "cf-connecting-ip", "forwarded"]) expect(h.get(k), k).toBeNull();
    expect(h.get("cookie")).toBe("wms_session=abc");
    expect(h.get("content-type")).toBe("application/json");
    expect(h.get("x-locale")).toBe("it");
  });
  it("a caller's own secret or address header never survives: only the configured secret is ever sent", () => {
    const sent = { "x-stokka-edge": "caller-guess", "x-stokka-client-ip": "6.6.6.6" };
    const without = edgeHeaders(new Headers(sent), undefined, true);
    expect(without.get("x-stokka-edge")).toBeNull();
    expect(without.get("x-stokka-client-ip")).toBeNull();
    const withSecret = edgeHeaders(new Headers(sent), S, true);
    expect(withSecret.get("x-stokka-edge")).toBe(S);
    expect(withSecret.get("x-stokka-client-ip")).toBeNull(); // no platform address was present, so none is claimed
  });
  it("adds the secret and the platform's address, never the caller's", () => {
    const h = edgeHeaders(new Headers({ "x-vercel-forwarded-for": "203.0.113.9", "x-forwarded-for": "203.0.113.9", "x-stokka-client-ip": "6.6.6.6", "x-stokka-edge": "guess" }), S, true);
    expect(h.get("x-stokka-edge")).toBe(S);
    expect(h.get("x-stokka-client-ip")).toBe("203.0.113.9");
    expect(h.get("x-forwarded-for")).toBeNull();
  });
  it("off Vercel the incoming address headers are the caller's own, so none is passed on, but the secret still is", () => {
    const h = edgeHeaders(new Headers({ "x-real-ip": "6.6.6.6", "x-forwarded-for": "6.6.6.6", "x-vercel-forwarded-for": "6.6.6.6" }), S, false);
    expect(h.get("x-stokka-client-ip")).toBeNull();
    expect(h.get("x-stokka-edge")).toBe(S);
  });
  it("takes only the first entry of a list, and adds nothing when there is no address", () => {
    expect(edgeHeaders(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }), S, true).get("x-stokka-client-ip")).toBe("203.0.113.9");
    const none = edgeHeaders(new Headers({}), S);
    expect(none.get("x-stokka-edge")).toBe(S);
    expect(none.get("x-stokka-client-ip")).toBeNull();
  });
});
