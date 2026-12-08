import { describe, expect, it } from "vitest";
import { codeAt, groupCode, parseSetup, secondsLeft } from "@/lib/authenticator/totp";

// RFC 6238 appendix B: the SHA-1 secret is the ASCII string 12345678901234567890
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SECRET256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";

describe("TiTech Authenticator codes", () => {
  it("matches the RFC 6238 test values", async () => {
    const base = { secret: SECRET, algorithm: "SHA-1" as const, period: 30 };
    expect(await codeAt({ ...base, digits: 8 }, 59_000)).toBe("94287082");
    expect(await codeAt({ ...base, digits: 8 }, 1111111109_000)).toBe("07081804");
    expect(await codeAt({ ...base, digits: 6 }, 59_000)).toBe("287082");
    expect(await codeAt({ secret: SECRET256, algorithm: "SHA-256", digits: 8, period: 30 }, 59_000)).toBe("46119246");
  });
  it("reads an otpauth link", () => {
    const p = parseSetup(`otpauth://totp/Stokka:ann%40acme.it?secret=${SECRET}&issuer=Stokka&digits=6&period=30`);
    expect(p).toMatchObject({ issuer: "Stokka", name: "ann@acme.it", secret: SECRET, digits: 6, period: 30, algorithm: "SHA-1" });
  });
  it("reads a bare key with spaces and lower case", () => {
    expect(parseSetup("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", "Me").secret).toBe(SECRET);
  });
  it("refuses bad input with a readable message", () => {
    expect(() => parseSetup("")).toThrow(/Paste/);
    expect(() => parseSetup("not a key!!")).toThrow(/valid setup key/);
    expect(() => parseSetup("otpauth://hotp/x?secret=" + SECRET)).toThrow(/time-based/);
  });
  it("counts the seconds left and groups the code", () => {
    expect(secondsLeft(30, 59_000)).toBe(1);
    expect(secondsLeft(30, 60_000)).toBe(30);
    expect(groupCode("287082")).toBe("287 082");
  });
});
