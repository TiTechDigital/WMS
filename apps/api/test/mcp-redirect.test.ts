import { describe, expect, it } from "vitest";
import { redirectAllowed } from "../src/mcp/oauth.js";

describe("connector sign-in redirects", () => {
  it("accepts Claude and ChatGPT over https", () => {
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
  });
  it("accepts loopback over http for desktop and CLI clients", () => {
    expect(redirectAllowed("http://127.0.0.1:53123/callback")).toBe(true);
  });
  it("refuses other hosts, plain http and look-alikes", () => {
    expect(redirectAllowed("https://evil.example/cb")).toBe(false);
    expect(redirectAllowed("http://chatgpt.com/cb")).toBe(false);
    expect(redirectAllowed("https://chatgpt.com.evil.example/cb")).toBe(false);
    expect(redirectAllowed("https://user:pw@chatgpt.com/cb")).toBe(false);
  });
});
