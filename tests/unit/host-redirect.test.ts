import { describe, expect, it } from "vitest";
import { hostRedirect, isMarketingPath } from "@/lib/site-content";

describe("stokkawms.com and wms.titechdigital.it", () => {
  it("stokkawms.com serves the public pages, the connector pages and plain files", () => {
    for (const p of ["/", "/funzioni", "/settori/", "/sicurezza", "/contatti", "/claude", "/chatgpt/privacy", "/robots.txt", "/sitemap.xml", "/favicon.ico", "/_next/static/x.js"]) {
      expect(hostRedirect("stokkawms.com", p, ""), p).toBeNull();
      expect(hostRedirect("www.stokkawms.com", p, ""), p).toBeNull();
    }
  });
  it("on stokkawms.com the app, the API and the MCP connector go to wms.titechdigital.it, path and query kept", () => {
    expect(hostRedirect("stokkawms.com", "/login", "?next=/dashboard")).toBe("https://wms.titechdigital.it/login?next=/dashboard");
    for (const p of ["/dashboard", "/handheld", "/portal", "/mcp", "/api/health", "/oauth/authorize", "/.well-known/oauth-authorization-server"]) {
      expect(hostRedirect("STOKKAWMS.COM:443", p, ""), p).toBe(`https://wms.titechdigital.it${p}`);
    }
  });
  it("wms.titechdigital.it keeps everything while the new domain is not live", () => {
    for (const p of ["/", "/funzioni", "/login", "/mcp"]) expect(hostRedirect("wms.titechdigital.it", p, "", false), p).toBeNull();
  });
  it("once live, only the public pages move from wms.titechdigital.it; the app and MCP stay", () => {
    expect(hostRedirect("wms.titechdigital.it", "/", "", true)).toBe("https://stokkawms.com/");
    expect(hostRedirect("wms.titechdigital.it", "/funzioni/", "?a=1", true)).toBe("https://stokkawms.com/funzioni?a=1");
    for (const p of ["/login", "/dashboard", "/mcp", "/api/x", "/claude", "/chatgpt/terms", "/handheld"]) expect(hostRedirect("wms.titechdigital.it", p, "", true), p).toBeNull();
  });
  it("preview and local hosts never move", () => {
    expect(hostRedirect("localhost:3000", "/login", "", true)).toBeNull();
    expect(hostRedirect("wms-git-main.vercel.app", "/", "", true)).toBeNull();
  });
  it("isMarketingPath", () => {
    expect(isMarketingPath("/login")).toBe(false);
    expect(isMarketingPath("/claude/privacy")).toBe(true);
  });
});
