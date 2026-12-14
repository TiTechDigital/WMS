import { describe, expect, it } from "vitest";
import { pageLang } from "@/lib/site-content";

describe("pageLang", () => {
  it("declares Italian for the public marketing pages, with or without a trailing slash", () => {
    for (const p of ["/", "/funzioni", "/settori", "/sicurezza", "/contatti", "/funzioni/", "/contatti/"]) expect(pageLang(p)).toBe("it");
  });
  it("keeps English for the application and everything else", () => {
    for (const p of ["/login", "/dashboard", "/handheld", "/portal", "/claude", "/chatgpt/terms", "/funzioni-extra", "/api/x"]) expect(pageLang(p)).toBe("en");
  });
});
