import { describe, expect, it } from "vitest";
import { checkDigit, hasValidCheckDigit, parseGs1 } from "@/lib/gs1";
import { resolveScan } from "@/lib/scan-resolve";
import { PATTERNS, feedback } from "@/lib/feedback";
import { createWedgeDetector } from "@/lib/wedge";

describe("check digits", () => {
  it("validates EAN-13, UPC-A and GTIN-14", () => {
    expect(hasValidCheckDigit("5901234123457")).toBe(true);
    expect(hasValidCheckDigit("5901234123458")).toBe(false);
    expect(hasValidCheckDigit("036000291452")).toBe(true);
    expect(hasValidCheckDigit("09506000134352")).toBe(true);
    expect(hasValidCheckDigit("12345")).toBe(false);
  });
  it("computes the digit", () => { expect(checkDigit("590123412345")).toBe(7); });
});

describe("GS1 element strings", () => {
  it("reads the printed form", () => {
    expect(parseGs1("(01)09506000134352(17)261231(10)LOT42(21)SN9")).toEqual({ gtin: "09506000134352", expiry: "2026-12-31", lot: "LOT42", serial: "SN9" });
  });
  it("reads the raw form with group separators and a symbology prefix", () => {
    expect(parseGs1("]C10109506000134352" + "10LOT42\x1d" + "17261200")).toEqual({ gtin: "09506000134352", lot: "LOT42", expiry: "2026-12-31" });
  });
  it("reads quantity and SSCC", () => {
    const sscc = "00614141123456789" + checkDigit("00614141123456789");
    expect(parseGs1("00" + sscc)?.sscc).toBe(sscc);
    expect(parseGs1("(02)09506000134352(37)24")?.quantity).toBe(24);
  });
  it("does not treat an ordinary barcode or a bad check digit as GS1", () => {
    expect(parseGs1("5901234123457")).toBeNull();
    expect(parseGs1("(01)09506000134353(10)A")).toBeNull();
    expect(parseGs1("hello")).toBeNull();
  });
});

describe("resolveScan", () => {
  const products = [{ id: "p1", sku: "WID-1", barcode: "9506000134352", name: "W" }] as never;
  const locations = [{ id: "l1", code: "A-01-01" }] as never;
  const d = { products, locations, lpns: [{ id: "LPN-00000001" }] as never, orders: [{ id: "SO-1" }] as never };
  it("recognises each kind", () => {
    expect(resolveScan("a-01-01", d).kind).toBe("location");
    expect(resolveScan("WID-1", d).kind).toBe("product");
    expect(resolveScan("LPN-00000001", d).kind).toBe("lpn");
    expect(resolveScan("SO-1", d).kind).toBe("order");
    expect(resolveScan("nope", d).kind).toBe("unknown");
  });
  it("takes lot and expiry from GS1 data and matches a GTIN-14 to an EAN", () => {
    const r = resolveScan("(01)09506000134352(17)261231(10)LOT42", d);
    expect(r).toMatchObject({ kind: "product", lot: "LOT42", expiry: "2026-12-31" });
  });
});

describe("feedback and scanner terminators", () => {
  it("has a pattern for every tone and does not throw without audio", () => {
    for (const t of ["good", "bad", "warn", "done"] as const) { expect(PATTERNS[t].length).toBeGreaterThan(0); expect(() => feedback(t)).not.toThrow(); }
  });
  it("ends a scan with Tab and drops a prefix", () => {
    const got: string[] = []; let t = 0;
    const det = createWedgeDetector({ onScan: (c) => got.push(c), suffix: "Tab", prefix: "~", now: () => t });
    for (const ch of "~ABCD1234") { t += 5; det.key(ch); }
    t += 5; det.key("Enter"); expect(got).toEqual([]);
    for (const ch of "~ABCD1234") { t += 5; det.key(ch); }
    t += 5; det.key("Tab");
    expect(got).toEqual(["ABCD1234"]);
  });
});
