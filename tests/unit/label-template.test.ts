import { describe, expect, it } from "vitest";
import { defaultTemplate, LABEL_KINDS, renderSvg, renderZpl, SAMPLE, validateTemplate, type LabelTemplate } from "@/lib/label-template";
import { checkDigit } from "@/lib/gs1";

const item = { ...SAMPLE.item, gtin14: "0061414112345" + checkDigit("0061414112345") };

describe("label designer", () => {
  it("every starting design is valid and prints with its sample data", () => {
    for (const k of LABEL_KINDS) {
      const t = defaultTemplate(k);
      expect(validateTemplate(t), k).toEqual([]);
      const z = renderZpl(t, k === "item" ? item : SAMPLE[k]);
      expect(z.startsWith("^XA") && z.endsWith("^XZ")).toBe(true);
    }
  });
  it("fills fields, and strips printer control characters from the values", () => {
    const z = renderZpl(defaultTemplate("location"), { code: "A^FS~DG\\1" });
    expect(z).toContain("^FDA FS DG 1^FS");
    expect(z).not.toContain("~DG");
  });
  it("writes an RFID tag from the item's own fields", () => {
    const z = renderZpl(defaultTemplate("item"), item);
    expect(z).toMatch(/\^RFW,H,,,A\^FD[0-9A-F]{24}\^FS/);
  });
  it("explains what is wrong in plain words", () => {
    const t = defaultTemplate("location");
    const bad = (over: Partial<LabelTemplate>, want: RegExp) => expect(validateTemplate({ ...t, ...over }).join(" ")).toMatch(want);
    bad({ widthDots: 50 }, /between 200 and 2400/);
    bad({ name: "" }, /name/);
    bad({ elements: [{ type: "text", x: 5000, y: 0, size: 40, text: "x" }] }, /outside the label/);
    bad({ elements: [{ type: "text", x: 0, y: 0, size: 40, text: "{nope}" }] }, /\{nope\} is not a field/);
    bad({ elements: [{ type: "barcode", x: 0, y: 0, height: 5, text: "x" }] }, /barcode height/);
    bad({ elements: Array.from({ length: 41 }, () => ({ type: "box", x: 0, y: 0, w: 5, h: 5, thickness: 1 })) as never }, /at most 40/);
    bad({ elements: [{ type: "evil" } as never] }, /unknown type/);
    expect(validateTemplate(null)).not.toEqual([]);
  });
  it("never prints a broken design", () => {
    expect(() => renderZpl({ ...defaultTemplate("location"), widthDots: 1 }, SAMPLE.location)).toThrow(/between/);
  });
  it("draws a preview that shows the filled text and cannot inject markup", () => {
    const svg = renderSvg(defaultTemplate("location"), { code: "<script>x</script>" });
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg.startsWith("<svg")).toBe(true);
  });
});

import { zplWith } from "@/lib/label-store";
describe("using the company's design", () => {
  const standard = () => "STANDARD";
  it("uses a valid design and falls back to the standard label otherwise", () => {
    const mine = { ...defaultTemplate("location"), name: "Mine", elements: [{ type: "text", x: 10, y: 10, size: 50, text: "X {code}" }] } as LabelTemplate;
    expect(zplWith({ location: mine }, "location", { code: "A1" }, standard)).toContain("^FDX A1^FS");
    expect(zplWith({}, "location", { code: "A1" }, standard)).toBe("STANDARD");
    expect(zplWith({ location: { ...mine, widthDots: 1 } }, "location", { code: "A1" }, standard)).toBe("STANDARD");
    expect(zplWith({ location: mine }, "lpn", { id: "x" }, standard)).toBe("STANDARD");
  });
});
