import { describe, expect, it } from "vitest";
import { detectScanner, type KeyEvt } from "@/lib/scanner-detect";

/** A scan as a scanner would type it: a key every `gap` ms and an ending key. */
const scan = (code: string, end: string | null, gap = 8, start = 0): KeyEvt[] => {
  const ev = [...code].map((key, i) => ({ key, t: start + i * gap }));
  if (end) ev.push({ key: end, t: start + code.length * gap });
  return ev;
};

describe("scanner detection", () => {
  it("finds Enter, no prefix, and a gap with room to spare", () => {
    const d = detectScanner([scan("LOC-A-01-01", "Enter"), scan("AUT-12932", "Enter")])!;
    expect(d.config).toMatchObject({ suffix: "Enter", prefix: "", maxGapMs: 40 });
    expect(d.codes).toEqual(["LOC-A-01-01", "AUT-12932"]);
    expect(d.warnings).toEqual([]);
  });
  it("finds Tab and a symbol prefix shared by every scan, but never treats letters as a prefix", () => {
    const d = detectScanner([scan("#4006381333931", "Tab", 12), scan("#LOC-A-01", "Tab", 12)])!;
    expect(d.config).toMatchObject({ suffix: "Tab", prefix: "#", maxGapMs: 40 });
    expect(d.codes).toEqual(["4006381333931", "LOC-A-01"]);
    const same = detectScanner([scan("LOC-A-01", "Enter"), scan("LOC-A-02", "Enter")])!;
    expect(same.config.prefix).toBe("");
  });
  it("sizes the gap for a slow scanner", () => {
    const d = detectScanner([scan("ABCD1234", "Enter", 30), scan("WXYZ9876", "Enter", 30)])!;
    expect(d.slowestGapMs).toBe(30);
    expect(d.config.maxGapMs).toBe(75);
  });
  it("warns about a missing ending key, mixed ending keys, typing and very short codes", () => {
    expect(detectScanner([scan("ABCD1234", null)])!.warnings).toContain("no-end-key");
    expect(detectScanner([scan("ABCD1234", "Enter"), scan("WXYZ9876", "Tab")])!.warnings).toContain("mixed-end-keys");
    expect(detectScanner([scan("ABCD1234", "Enter", 250)])!.warnings).toContain("looks-typed");
    expect(detectScanner([scan("AB", "Enter")])!.warnings).toContain("too-short");
  });
  it("returns nothing when no characters were seen", () => {
    expect(detectScanner([])).toBeNull();
    expect(detectScanner([[{ key: "Enter", t: 0 }]])).toBeNull();
  });
});
