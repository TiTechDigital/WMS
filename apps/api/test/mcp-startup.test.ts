import { describe, expect, it } from "vitest";
import { resolveMcpPublicUrl } from "../src/mcp/startup-check.js";

describe("connector public address at start-up", () => {
  const base = { mcpEnabled: true, mcpPublicUrl: "", appUrl: "https://wms.example.com" };
  it("does nothing when the connector is off", () => {
    expect(resolveMcpPublicUrl({ ...base, mcpEnabled: false }, true)).toEqual({ url: "", usedFallback: false });
  });
  it("uses the address that was set, without a trailing slash", () => {
    expect(resolveMcpPublicUrl({ ...base, mcpPublicUrl: "https://wms.example.com/" }, true)).toEqual({ url: "https://wms.example.com", usedFallback: false });
  });
  it("falls back to the web app's address when none was set", () => {
    expect(resolveMcpPublicUrl(base, true)).toEqual({ url: "https://wms.example.com", usedFallback: true });
  });
  it("refuses to start in production without a plain https address", () => {
    expect(() => resolveMcpPublicUrl({ ...base, appUrl: "http://localhost:3000" }, true)).toThrow(/https/);
    expect(() => resolveMcpPublicUrl({ ...base, mcpPublicUrl: "https://wms.example.com/path" }, true)).toThrow(/https/);
    expect(() => resolveMcpPublicUrl({ ...base, mcpPublicUrl: "relative" }, true)).toThrow(/https/);
    expect(resolveMcpPublicUrl({ ...base, appUrl: "http://localhost:3000" }, false).url).toBe("http://localhost:3000");
  });
});
