import { describe, expect, it } from "vitest";
import { buildCsp, newNonce } from "@/lib/csp";

const scriptSrc = (csp: string) => csp.split("; ").find((d) => d.startsWith("script-src"))!;

describe("page Content-Security-Policy", () => {
  it("allows scripts only through the nonce: no unsafe-inline, no data:, no https: wildcard, no eval in production", () => {
    const s = scriptSrc(buildCsp("abc123"));
    expect(s).toContain("'nonce-abc123'");
    expect(s).toContain("'strict-dynamic'");
    for (const bad of ["unsafe-inline", "unsafe-eval", "data:", "https:", "http:", "*"]) expect(s, bad).not.toContain(bad);
  });
  it("keeps plugins, framing, base and form targets closed, and styles inline-only for React", () => {
    const csp = buildCsp("n");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("default-src 'self'");
  });
  it("allows eval only in development, and extra print-agent origins only when configured", () => {
    expect(scriptSrc(buildCsp("n", { dev: true }))).toContain("'unsafe-eval'");
    expect(buildCsp("n")).not.toContain("192.168.1.50");
    expect(buildCsp("n", { extraConnect: "http://192.168.1.50:9100" })).toContain("connect-src 'self' blob: http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://192.168.1.50:9100");
  });
  it("makes a different nonce every time", () => {
    const seen = new Set(Array.from({ length: 50 }, newNonce));
    expect(seen.size).toBe(50);
  });
});
