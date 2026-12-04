import { describe, expect, it } from "vitest";
import { DEFAULT_WIDGETS, moveWidget, normalizeWidgets } from "@/lib/domain/widgets";

describe("widgets", () => {
  it("falls back to all widgets for missing or corrupt data", () => {
    for (const bad of [null, undefined, "x", 5, {}]) expect(normalizeWidgets(bad)).toEqual(DEFAULT_WIDGETS);
  });
  it("keeps known ids once, in saved order, and allows an empty selection", () => {
    expect(normalizeWidgets(["alerts", "nope", "alerts", 3, "shelf-life"])).toEqual(["alerts", "shelf-life"]);
    expect(normalizeWidgets([])).toEqual([]);
  });
  it("moves widgets within bounds", () => {
    expect(moveWidget(["alerts", "shelf-life"], "shelf-life", -1)).toEqual(["shelf-life", "alerts"]);
    expect(moveWidget(["alerts", "shelf-life"], "alerts", -1)).toEqual(["alerts", "shelf-life"]);
    expect(moveWidget(["alerts"], "ops-kpis", 1)).toEqual(["alerts"]);
  });
});
