import { describe, expect, it } from "vitest";
import { alignElements, barcodeSvg, boundsOf, canRedo, canUndo, commit, defaultDesign, designIssues, distributeElements, dimensions, fill, fromLegacy, layoutBarcode, newHistory, newId, pageCount, parseGs1, rasterToGfa, redo, renderDocumentHtml, renderSvg, renderZpl, resizeRect, rotateRaster, SAMPLE_FIELDS, SAMPLE_ROWS, snap, threshold, undo, validateBarcodeData, wrapText, DESIGN_KINDS, isDocKind, type Design, type DesignElement } from "@/lib/design";
import { defaultTemplate } from "@/lib/label-template";

const label = (els: DesignElement[]): Design => ({ version: 2, kind: "location", name: "t", page: { w: 100, h: 50 }, dpi: 203, elements: els });

describe("barcode data", () => {
  it("accepts good data and explains bad data", () => {
    expect(validateBarcodeData("code128", "ABC-123")).toBeNull();
    expect(validateBarcodeData("ean13", "590123412345")).toBeNull();
    expect(validateBarcodeData("ean13", "5901234123457")).toBeNull();
    expect(validateBarcodeData("ean13", "5901234123458")).toMatch(/check digit/);
    expect(validateBarcodeData("ean13", "12")).toMatch(/digits/);
    expect(validateBarcodeData("code39", "abc")).toMatch(/A-Z/);
    expect(validateBarcodeData("itf", "123")).toMatch(/even/);
    expect(validateBarcodeData("gs1-128", "106141411234567897")).toMatch(/\(AI\)/);
    expect(validateBarcodeData("gs1-128", "(00)1061414112345678")).toMatch(/18 digits/);
    expect(validateBarcodeData("gs1-128", "(00)106141411234567897")).toBeNull();
    expect(validateBarcodeData("code128", "")).toBe("empty");
  });
  it("lets {fields} through until they are filled", () => {
    expect(validateBarcodeData("ean13", "{gtin}")).toBeNull();
  });
  it("parses GS1 element strings", () => {
    expect(parseGs1("(01)00614141123452(17)270331(10)L2640")).toEqual([{ ai: "01", value: "00614141123452" }, { ai: "17", value: "270331" }, { ai: "10", value: "L2640" }]);
    expect(parseGs1("nope")).toBeNull();
  });
  it("measures real symbols", () => {
    expect(dimensions("ean13", "5901234123457")?.modules).toBe(95);
    expect(dimensions("qr", "hello")?.cols).toBe(21);
    expect(layoutBarcode("ean13", "5901234123457", 400, 100).mw).toBe(4);
    const L = layoutBarcode("code128", "ABC", 10, 100);
    expect(L.mw).toBe(1);
    expect(barcodeSvg("qr", "hello")).toContain("<svg");
  });
});

describe("fill and wrap", () => {
  it("fills known fields and blanks unknown ones", () => {
    expect(fill("Lot {lot} / {nope}", { lot: "A1" })).toBe("Lot A1 / ");
    expect(fill("{n}", { n: 0 })).toBe("0");
  });
  it("wraps on words and honours line breaks", () => {
    const lines = wrapText("alpha beta gamma delta", 20, 4);
    expect(lines.length).toBeGreaterThan(1);
    expect(wrapText("a\nb", 100, 4)).toEqual(["a", "b"]);
    expect(wrapText("a b c", 100, 4, undefined, false, false)).toEqual(["a b c"]);
  });
});

describe("validation", () => {
  it("accepts every default design", () => {
    for (const k of DESIGN_KINDS) expect(designIssues(defaultDesign(k)), k).toEqual([]);
  });
  it("finds the usual mistakes", () => {
    const d = label([
      { id: "a", type: "text", x: 0, y: 0, w: 10, h: 5, text: "x", size: 0 },
      { id: "a", type: "box", x: 0, y: 0, w: -1, h: 5, thickness: 1 },
      { id: "b", type: "barcode", x: 0, y: 0, w: 20, h: 10, symbology: "ean13", data: "123" },
      { id: "c", type: "image", x: 0, y: 0, w: 10, h: 10, src: "http://x/y.png" },
      { id: "d", type: "table", x: 0, y: 0, w: 10, h: 10, columns: [{ header: "a", field: "b", w: 1 }], rowH: 5, size: 3 },
    ]);
    const msgs = designIssues(d).map((i) => i.message).join("|");
    expect(msgs).toMatch(/size 1/);
    expect(msgs).toMatch(/duplicate/);
    expect(msgs).toMatch(/size must be positive/);
    expect(msgs).toMatch(/barcode:/);
    expect(msgs).toMatch(/embedded/);
    expect(msgs).toMatch(/tables are for documents/);
    expect(designIssues({ version: 1 }).length).toBeGreaterThan(0);
    expect(designIssues(null)[0].message).toBe("not a design");
    const big = label([]); big.page.w = 5000;
    expect(designIssues(big)[0].message).toMatch(/page must be/);
  });
});

describe("geometry", () => {
  it("snaps and resizes keeping the far edge", () => {
    expect(snap(3.14, 1)).toBe(3);
    expect(snap(3.14, 0)).toBe(3.14);
    const r = resizeRect({ x: 10, y: 10, w: 20, h: 10 }, "nw", 5, 5, { grid: 1 });
    expect(r).toEqual({ x: 15, y: 15, w: 15, h: 5 });
    expect(resizeRect({ x: 10, y: 10, w: 20, h: 10 }, "e", -100, 0)).toMatchObject({ x: 10, w: 1 });
    const kr = resizeRect({ x: 0, y: 0, w: 20, h: 10 }, "se", 10, 0, { keepRatio: true });
    expect(kr.w / kr.h).toBeCloseTo(2);
  });
  it("rotates bounds about the centre", () => {
    const b = boundsOf({ id: "a", type: "box", x: 10, y: 10, w: 20, h: 10, thickness: 1, rotation: 90 });
    expect(b).toEqual({ x: 15, y: 5, w: 10, h: 20 });
  });
  it("aligns and distributes", () => {
    const els: DesignElement[] = [
      { id: "a", type: "box", x: 0, y: 0, w: 10, h: 10, thickness: 1 },
      { id: "b", type: "box", x: 20, y: 5, w: 10, h: 10, thickness: 1 },
      { id: "c", type: "box", x: 90, y: 9, w: 10, h: 10, thickness: 1 },
    ];
    expect(alignElements(els, "left").b.x).toBe(0);
    expect(alignElements(els, "right").a.x).toBe(90);
    expect(alignElements([els[0]], "hcenter", { w: 100, h: 50 }).a.x).toBe(45);
    const d = distributeElements(els, "h");
    expect(d.b.x).toBe(45);
    expect(distributeElements(els.slice(0, 2), "h")).toEqual({});
  });
  it("makes unique ids", () => {
    const els = defaultDesign("location").elements;
    expect(els.map((e) => e.id)).not.toContain(newId(els));
  });
});

describe("history", () => {
  it("undoes, redoes and merges a drag into one step", () => {
    let h = newHistory(1);
    h = commit(h, 2, "drag"); h = commit(h, 3, "drag"); h = commit(h, 4, "drag");
    expect(h.past).toEqual([1]);
    h = commit(h, 5);
    expect(canUndo(h)).toBe(true);
    h = undo(h); expect(h.present).toBe(4);
    h = undo(h); expect(h.present).toBe(1);
    expect(undo(h)).toBe(h);
    h = redo(h); expect(h.present).toBe(4);
    expect(canRedo(h)).toBe(true);
    h = commit(h, 9); expect(canRedo(h)).toBe(false);
  });
});

describe("ZPL", () => {
  it("prints every default label kind", () => {
    for (const k of ["location", "lpn", "receipt", "item"] as const) {
      const z = renderZpl(defaultDesign(k), SAMPLE_FIELDS[k]);
      expect(z.startsWith("^XA")).toBe(true); expect(z.endsWith("^XZ")).toBe(true);
      expect(z).toContain("^PW812");
    }
    expect(renderZpl(defaultDesign("lpn"), SAMPLE_FIELDS.lpn)).toContain("^FDLPN-000123");
    expect(renderZpl(defaultDesign("item"), SAMPLE_FIELDS.item)).toContain("^RFW");
  });
  it("converts millimetres to dots for the printer's resolution", () => {
    const d = label([{ id: "a", type: "box", x: 10, y: 5, w: 20, h: 10, thickness: 1 }]);
    expect(renderZpl(d, {})).toContain("^FO80,40^GB160,80,8^FS");
    expect(renderZpl({ ...d, dpi: 300 }, {})).toContain("^PW1181");
  });
  it("uses the right commands and orientation", () => {
    const d = label([
      { id: "a", type: "barcode", x: 5, y: 5, w: 60, h: 15, symbology: "gs1-128", data: "(00)106141411234567897", readable: true },
      { id: "b", type: "barcode", x: 5, y: 25, w: 20, h: 20, symbology: "qr", data: "hi", rotation: 90 },
      { id: "c", type: "text", x: 40, y: 25, w: 40, h: 6, text: "Hello", size: 4, rotation: 180, invert: true, bold: true },
    ]);
    const z = renderZpl(d, {});
    expect(z).toMatch(/\^BCN,\d+,Y,N,N,D\^FD\(00\)106141411234567897/);
    expect(z).toContain("^BQR,2,");
    expect(z).toContain("^A0I,");
    expect(z).toContain("^FR");
  });
  it("refuses a barcode that cannot carry its data, a hidden one is skipped", () => {
    const d = label([{ id: "a", type: "barcode", x: 0, y: 0, w: 40, h: 10, symbology: "ean13", data: "{gtin}" }]);
    expect(() => renderZpl(d, { gtin: "12" })).toThrow(/digits/);
    expect(renderZpl(d, { gtin: "590123412345" })).toContain("^BEN");
    expect(renderZpl({ ...d, elements: [{ ...d.elements[0], hidden: true }] }, { gtin: "12" })).not.toContain("^BE");
  });
  it("refuses documents and invalid designs", () => {
    expect(() => renderZpl(defaultDesign("packing_slip"), {})).toThrow(/normal printer/);
    expect(() => renderZpl({ ...label([]), page: { w: 1, h: 1 } }, {})).toThrow(/page must/);
  });
  it("wraps with a field block and keeps line breaks only when wrapping", () => {
    const d = label([{ id: "a", type: "text", x: 0, y: 0, w: 40, h: 20, text: "a\nb", size: 3, wrap: true }]);
    expect(renderZpl(d, {})).toContain("a\\&b");
    expect(renderZpl(label([{ ...d.elements[0], wrap: false } as never]), {})).toContain("^FDa b");
  });
  it("skips empty text and strips ZPL control characters from data", () => {
    const d = label([{ id: "a", type: "text", x: 0, y: 0, w: 40, h: 6, text: "{x}", size: 3 }, { id: "b", type: "text", x: 0, y: 10, w: 40, h: 6, text: "a^b~c", size: 3 }]);
    const z = renderZpl(d, {});
    expect(z).not.toContain("^FD^FS");
    expect(z).toContain("a b c");
  });
});

describe("pictures", () => {
  it("thresholds, rotates and encodes", () => {
    const r = threshold([0, 255, 255, 0], 2, 2, 128);
    expect(Array.from(r.bits)).toEqual([1, 0, 0, 1]);
    expect(rasterToGfa(r)).toBe("^GFA,2,2,1,8040");
    const rot = rotateRaster({ w: 2, h: 1, bits: Uint8Array.from([1, 0]) }, 90);
    expect([rot.w, rot.h, Array.from(rot.bits)]).toEqual([1, 2, [1, 0]]);
    expect(rotateRaster(r, 180).bits[0]).toBe(1);
    expect(rotateRaster(r, 0)).toBe(r);
  });
});

describe("SVG and documents", () => {
  it("draws a label picture with real bars", () => {
    const s = renderSvg(defaultDesign("lpn"), { fields: SAMPLE_FIELDS.lpn });
    expect(s).toContain('viewBox="0 0 101.6 152.4"');
    expect(s).toContain("LPN-000123");
    expect(s).toContain("<path");
  });
  it("shows an invalid barcode as an error box", () => {
    const s = renderSvg(label([{ id: "a", type: "barcode", x: 0, y: 0, w: 40, h: 10, symbology: "ean13", data: "12" }]), { fields: {} });
    expect(s).toContain("#dc2626");
  });
  it("escapes text", () => {
    const s = renderSvg(label([{ id: "a", type: "text", x: 0, y: 0, w: 40, h: 6, text: "<b>&", size: 3 }]), { fields: {} });
    expect(s).toContain("&lt;b&gt;&amp;");
    expect(s).not.toContain("<b>");
  });
  it("paginates a long table and repeats header, footer only on the last page", () => {
    const d = defaultDesign("packing_slip");
    const rows = Array.from({ length: 80 }, (_, i) => ({ line: i + 1, sku: `S${i}`, name: "x", quantity: 1, shipped: 1 }));
    expect(pageCount(d, SAMPLE_ROWS)).toBe(1);
    const n = pageCount(d, rows);
    expect(n).toBeGreaterThan(2);
    const first = renderSvg(d, { fields: SAMPLE_FIELDS.packing_slip, rows }, { page: 1 });
    const last = renderSvg(d, { fields: SAMPLE_FIELDS.packing_slip, rows }, { page: n });
    expect(first).toContain("SHIP TO"); expect(last).not.toContain("SHIP TO");
    expect(last).toContain("Units 72"); expect(first).not.toContain("Units 72");
    expect(last).toContain(`page ${n} of ${n}`);
    expect(last).toContain("S79"); expect(first).not.toContain("S79");
    expect(last).toContain("Description");
    const html = renderDocumentHtml(d, { fields: SAMPLE_FIELDS.packing_slip, rows });
    expect(html.match(/<section>/g)?.length).toBe(n);
    expect(html).toContain("@page{size:210mm 297mm");
  });
  it("a notFirst element skips page one", () => {
    const d = defaultDesign("delivery_note");
    d.elements.push({ id: "x1", type: "text", x: 12, y: 5, w: 50, h: 5, text: "CONTINUED", size: 3, pages: "notFirst" });
    const rows = Array.from({ length: 60 }, (_, i) => ({ line: i + 1, sku: `S${i}`, name: "x", shipped: 1 }));
    expect(renderSvg(d, { fields: SAMPLE_FIELDS.delivery_note, rows }, { page: 1 })).not.toContain("CONTINUED");
    expect(renderSvg(d, { fields: SAMPLE_FIELDS.delivery_note, rows }, { page: 2 })).toContain("CONTINUED");
  });
});

describe("old designs", () => {
  it("convert to millimetres and still print", () => {
    for (const k of ["location", "lpn", "receipt", "item"] as const) {
      const d = fromLegacy(defaultTemplate(k));
      expect(designIssues(d), k).toEqual([]);
      expect(d.page.w).toBeCloseTo(101.5, 0);
      expect(renderZpl(d, SAMPLE_FIELDS[k])).toContain("^XA");
    }
    expect(isDocKind("packing_slip")).toBe(true);
  });
});
