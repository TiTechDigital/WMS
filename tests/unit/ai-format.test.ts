import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline, splitSuggestions } from "@/lib/ai/format";
import { suggestionsFor, toolLabel } from "@/lib/ai/suggestions";

describe("splitSuggestions", () => {
  it("keeps facts and advice apart", () => {
    expect(splitSuggestions("Stock is 12.\n[[suggestion]]Reorder soon.[[/suggestion]]\nDone.")).toEqual([
      { kind: "fact", text: "Stock is 12." }, { kind: "suggestion", text: "Reorder soon." }, { kind: "fact", text: "Done." },
    ]);
  });
  it("treats an unfinished block as advice while streaming", () => {
    expect(splitSuggestions("Fact. [[suggestion]]Maybe mov")).toEqual([{ kind: "fact", text: "Fact." }, { kind: "suggestion", text: "Maybe mov" }]);
  });
  it("drops stray markers and empties", () => {
    expect(splitSuggestions("[[/suggestion]]  ")).toEqual([]);
  });
});

describe("markdown subset", () => {
  it("never produces HTML: markup stays literal text", () => {
    const b = parseBlocks("<img src=x onerror=alert(1)> **bold** [click](javascript:alert(1))");
    expect(b).toHaveLength(1);
    const inl = (b[0] as { inline: { t: string; v: string }[] }).inline;
    expect(inl.map((i) => i.v).join("")).toContain("<img src=x onerror=alert(1)>");
    expect(inl.map((i) => i.v).join("")).not.toContain("javascript:");
    expect(inl.some((i) => i.t === "bold" && i.v === "bold")).toBe(true);
  });
  it("reads lists, tables and code", () => {
    const b = parseBlocks("- a\n- b\n\n1. x\n2. y\n\n| SKU | Qty |\n|---|---|\n| A | 1 |\n\n```\ncode\n```");
    expect(b.map((x) => x.t)).toEqual(["ul", "ol", "table", "code"]);
  });
  it("parses inline code", () => { expect(parseInline("see `A-1` now")).toEqual([{ t: "text", v: "see " }, { t: "code", v: "A-1" }, { t: "text", v: " now" }]); });
});

describe("suggested questions", () => {
  it("fit the screen and the open item", () => {
    expect(suggestionsFor("/inventory", null).length).toBeGreaterThanOrEqual(3);
    expect(suggestionsFor("/orders", "order")[0]).toMatch(/order/i);
    expect(suggestionsFor("/nowhere", null).length).toBeGreaterThan(0);
  });
  it("labels tools in plain words", () => { expect(toolLabel("get_inventory")).not.toContain("_"); expect(toolLabel("zzz")).toBeTruthy(); });
});
