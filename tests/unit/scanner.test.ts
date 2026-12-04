import { describe, expect, it } from "vitest";
import { createDeduper, runScanLoop, type DetectorLike } from "@/lib/scanner";

describe("createDeduper", () => {
  it("accepts a value once per window and again after it", () => {
    const accept = createDeduper(1000);
    expect(accept("A", 0)).toBe(true);
    expect(accept("A", 500)).toBe(false);
    expect(accept("B", 500)).toBe(true);
    expect(accept("A", 1001)).toBe(true);
  });
});

describe("runScanLoop", () => {
  it("reports each distinct read once, ignores failed frames, and stops on abort", async () => {
    const frames: ({ rawValue: string }[] | Error)[] = [[], new Error("warming up"), [{ rawValue: "LOC-1" }], [{ rawValue: "LOC-1" }], [{ rawValue: "SKU-9" }, { rawValue: "" }]];
    let i = 0;
    const ctrl = new AbortController();
    const detector: DetectorLike = {
      async detect() {
        const f = frames[i++];
        if (i >= frames.length) ctrl.abort();
        if (f instanceof Error) throw f;
        return f ?? [];
      },
    };
    const seen: string[] = [];
    let t = 0;
    await runScanLoop({ detector, source: {} as CanvasImageSource, signal: ctrl.signal, onValue: (v) => seen.push(v), now: () => (t += 10), sleep: async () => undefined });
    expect(seen).toEqual(["LOC-1", "SKU-9"]);
    expect(i).toBe(frames.length);
  });

  it("returns immediately when already aborted", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    let called = false;
    await runScanLoop({ detector: { detect: async () => ((called = true), []) }, source: {} as CanvasImageSource, signal: ctrl.signal, onValue: () => undefined, sleep: async () => undefined });
    expect(called).toBe(false);
  });
});
