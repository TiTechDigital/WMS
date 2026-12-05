import { describe, expect, it } from "vitest";
import { checkDigit } from "@/lib/gs1";
import { decodeSgtin96, decodeSscc96, encodeSgtin96, encodeSscc96, looksLikeEpc, rfidWriteZpl } from "@/lib/rfid";

describe("RFID tag data (GS1 EPC)", () => {
  it("encodes the example from the GS1 tag data standard", () => {
    // urn:epc:tag:sgtin-96:3.0614141.812345.6789  (GTIN-14 80614141123458, serial 6789)
    expect(encodeSgtin96("80614141123458", 6789, 7, 3)).toBe("3074257BF7194E4000001A85");
  });
  it("decodes it back, for every company prefix length", () => {
    expect(decodeSgtin96("3074257BF7194E4000001A85")).toEqual({ gtin14: "80614141123458", serial: 6789n, filter: 3 });
    for (const n of [6, 7, 8, 9, 10, 11, 12]) {
      const body = "1" + "123456789012".slice(0, n) + "0".repeat(12 - n); // GTIN body of 13 digits
      const body13 = body.slice(0, 13);
      const gtin = body13 + String((10 - (body13.split("").reverse().reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0) % 10)) % 10);
      const tag = encodeSgtin96(gtin, 123456789, n);
      expect(decodeSgtin96(tag)).toMatchObject({ gtin14: gtin, serial: 123456789n });
    }
  });
  it("refuses a bad GTIN, a serial too big, and a prefix length that does not fit", () => {
    expect(() => encodeSgtin96("80614141123459", 1)).toThrow(/valid GTIN/);
    expect(() => encodeSgtin96("80614141123458", 1n << 38n)).toThrow(/too large/);
    expect(() => encodeSgtin96("80614141123458", 1, 5)).toThrow(/6 to 12/);
    expect(() => encodeSgtin96("80614141123458", 1, 7, 9)).toThrow(/filter/);
  });
  it("round-trips an SSCC pallet number", () => {
    const body = "10061414100000001"; // extension 1, company 0614141, serial 0000001
    const sscc = body + checkDigit(body);
    const tag = encodeSscc96(sscc, 7);
    expect(tag).toHaveLength(24);
    expect(tag.startsWith("31")).toBe(true);
    expect(decodeSscc96(tag)).toEqual({ sscc, filter: 2 });
    expect(() => encodeSscc96(body + ((checkDigit(body) + 1) % 10))).toThrow(/valid SSCC/);
  });
  it("does not mistake other things for tags", () => {
    expect(decodeSgtin96("not a tag")).toBeNull();
    expect(decodeSgtin96("3174257BF7194E4000001A85")).toBeNull(); // an SSCC header
    expect(decodeSscc96("3074257BF7194E4000001A85")).toBeNull();
    expect(looksLikeEpc("3074257BF7194E4000001A85")).toBe(true);
    expect(looksLikeEpc("ABCDEF012345678901234567")).toBe(false);
    expect(looksLikeEpc("AUT-12932")).toBe(false);
  });
  it("writes the tag with ZPL", () => {
    expect(rfidWriteZpl("3074257bf7194e4000001a85")).toContain("^RFW,H,,,A^FD3074257BF7194E4000001A85^FS");
    expect(() => rfidWriteZpl("xyz")).toThrow();
  });
});

import { resolveScan } from "@/lib/scan-resolve";
import { rfidItemLabelZpl } from "@/lib/domain/labels";
describe("RFID in the app", () => {
  const body = "0061414112345", gtin14 = body + checkDigit(body), other = "0061414199999" + checkDigit("0061414199999");
  const products = [{ id: "p1", sku: "AUT-1", name: "Oil", barcode: gtin14.slice(1) }] as never;
  it("a tag read finds the product and its serial", () => {
    const tag = encodeSgtin96(gtin14, 42, 7);
    const r = resolveScan(tag, { products, locations: [], lpns: [], orders: [] });
    expect(r).toMatchObject({ kind: "product", serial: "42" });
    expect((r as { product: { sku: string } }).product.sku).toBe("AUT-1");
    expect(resolveScan(encodeSgtin96(other, 1, 7), { products, locations: [], lpns: [], orders: [] }).kind).toBe("unknown");
  });
  it("an item label writes the tag and prints the same item", () => {
    const z = rfidItemLabelZpl({ gtin14, serial: 42, sku: "AUT-1", name: "Oil" });
    expect(z).toContain("^RFW,H,,,A^FD");
    expect(z).toContain(encodeSgtin96(gtin14, 42, 7));
    expect(z).toContain("SN 42");
    expect(z.startsWith("^XA") && z.endsWith("^XZ")).toBe(true);
  });
});
