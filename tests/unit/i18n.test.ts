import { afterEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setCurrentLocale, t, tx } from "@/lib/i18n";
import { it as itDict } from "@/lib/i18n/it";
import { sq as sqDict } from "@/lib/i18n/sq";

afterEach(() => setCurrentLocale("en"));

describe("t()", () => {
  it("returns the English text by default", () => {
    expect(t("Inventory")).toBe("Inventory");
  });
  it("translates and interpolates", () => {
    const key = Object.keys(itDict).find((k) => k.includes("{"))!;
    setCurrentLocale("it");
    expect(t(key, { a: "X" })).not.toContain("undefined");
  });
  it("falls back to English for unknown text", () => {
    setCurrentLocale("sq");
    expect(t("zzz not a key")).toBe("zzz not a key");
  });
  it("passes non-strings through tx()", () => {
    setCurrentLocale("sq");
    expect(tx(42 as unknown as string)).toBe(42);
  });
});

describe("plurals", () => {
  it("picks the form by the number", () => {
    expect(t("{n} order{n:|s}", { n: 1 })).toBe("1 order");
    expect(t("{n} order{n:|s}", { n: 3 })).toBe("3 orders");
    expect(t("{n} location{n: is|s are} not on the plan yet.", { n: 1 })).toBe("1 location is not on the plan yet.");
    expect(t("{n} location{n: is|s are} not on the plan yet.", { n: 2 })).toBe("2 locations are not on the plan yet.");
  });
  it("uses each language's own forms", () => {
    setCurrentLocale("it");
    expect(t("{size} matching location{size:|s}", { size: 1 })).toBe("1 ubicazione corrispondente");
    expect(t("{size} matching location{size:|s}", { size: 4 })).toBe("4 ubicazioni corrispondenti");
    setCurrentLocale("sq");
    expect(t("{n} new rack{n:|s}, about {slots} more locations once you create them.", { n: 1, slots: 20 })).toContain("1 raft i ri");
    expect(t("{n} new rack{n:|s}, about {slots} more locations once you create them.", { n: 2, slots: 20 })).toContain("2 rafte të reja");
  });
});

describe("dictionaries", () => {
  it("have the same keys and no empty values", () => {
    expect(Object.keys(sqDict).sort()).toEqual(Object.keys(itDict).sort());
    for (const d of [itDict, sqDict]) for (const v of Object.values(d)) expect(v.trim()).not.toBe("");
  });
  it("only use placeholders of the English text", () => {
    for (const [k, v] of Object.entries(itDict)) {
      const need = (k.match(/\{\w+\}/g) ?? []).sort();
      for (const ph of v.match(/\{\w+\}/g) ?? []) expect(need, k).toContain(ph);
      for (const ph of (sqDict as Record<string, string>)[k].match(/\{\w+\}/g) ?? []) expect(need, k).toContain(ph);
    }
  });
});
