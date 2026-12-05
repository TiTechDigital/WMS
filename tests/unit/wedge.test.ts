import { describe, expect, it } from "vitest";
import { createWedgeDetector, simulateScan } from "@/lib/wedge";

describe("wedge scanner detection", () => {
  const feed = (det: ReturnType<typeof createWedgeDetector>, text: string, clock: { t: number }, gap: number) => { for (const ch of text) { clock.t += gap; det.key(ch); } clock.t += gap; return det.key("Enter"); };
  it("reports a fast burst ended by Enter", () => {
    const clock = { t: 0 }; const got: string[] = [];
    const det = createWedgeDetector({ onScan: (c) => got.push(c), now: () => clock.t });
    expect(feed(det, "5901234123457", clock, 5)).toBe(true);
    expect(got).toEqual(["5901234123457"]);
  });
  it("ignores a person typing slowly, and short bursts", () => {
    const clock = { t: 0 }; const got: string[] = [];
    const det = createWedgeDetector({ onScan: (c) => got.push(c), now: () => clock.t });
    feed(det, "hello", clock, 300);
    feed(det, "ab", clock, 5);
    expect(got).toEqual([]);
  });
});

describe("simulateScan", () => {
  it("types into a focused field and submits its form", () => {
    document.body.innerHTML = '<form id="f"><input id="i" /></form>';
    const input = document.getElementById("i") as HTMLInputElement;
    let submitted = "";
    const form = document.getElementById("f") as HTMLFormElement;
    form.requestSubmit = () => { submitted = input.value; };
    expect(simulateScan("WIDGET-1", input)).toBe("field");
    expect(submitted).toBe("WIDGET-1");
  });
  it("falls back to key presses on the page", () => {
    const keys: string[] = [];
    const h = (e: KeyboardEvent) => keys.push(e.key);
    document.addEventListener("keydown", h);
    expect(simulateScan("AB12", null)).toBe("page");
    document.removeEventListener("keydown", h);
    expect(keys.join("")).toBe("AB12Enter");
  });
});
