import { describe, it, expect } from "vitest";
import { HIDDEN_FROM_CHATGPT, isChatGptClient } from "../src/mcp/tools.js";

describe("ChatGPT client filtering", () => {
  it("riconosce i redirect di ChatGPT/OpenAI", () => {
    expect(isChatGptClient(["https://chatgpt.com/connector_platform_oauth_redirect"])).toBe(true);
    expect(isChatGptClient(["https://platform.openai.com/apps-manage/oauth"])).toBe(true);
  });
  it("non riconosce altri client", () => {
    expect(isChatGptClient(["https://claude.ai/api/mcp/auth_callback"])).toBe(false);
    expect(isChatGptClient(["https://evilchatgpt.com/cb"])).toBe(false);
    expect(isChatGptClient(["not a url"])).toBe(false);
    expect(isChatGptClient([])).toBe(false);
  });
  it("nasconde gli strumenti di credenziali", () => {
    for (const n of ["create_user", "create_api_key", "create_device", "create_edi_partner"]) expect(HIDDEN_FROM_CHATGPT.has(n)).toBe(true);
  });
});
