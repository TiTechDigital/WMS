import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { CARTONS, bolHtml, cartonize, escapeHtml, labelZpl, manifestHtml, packItemsFor, packingSlipHtml, rateShop, trackingNumber, zoneFor, type PackItem } from "@/lib/domain/shipping";
import { code128Bars } from "@/lib/barcode";

const item = (o: Partial<PackItem> = {}): PackItem => ({ productId: "p", sku: "S", productName: "P", quantity: 1, l: 10, w: 10, h: 10, kg: 1, ...o });
const addr = { line1: "1 Main", city: "Boston", state: "MA", postalCode: "02101", country: "US" };

describe("cartonize", () => {
  it("packs everything exactly once, within weight and volume limits", () => {
    const items = [item({ productId: "a", quantity: 40, l: 12, w: 9, h: 8, kg: 0.4 }), item({ productId: "b", quantity: 3, l: 30, w: 20, h: 15, kg: 2.2 }), item({ productId: "c", quantity: 100, l: 5, w: 5, h: 5, kg: 0.1 })];
    const r = cartonize(items);
    expect(r.unpackable).toEqual([]);
    for (const it of items) expect(r.cartons.flatMap((c) => c.items).filter((x) => x.productId === it.productId).reduce((s, x) => s + x.quantity, 0)).toBe(it.quantity);
    for (const c of r.cartons) {
      expect(c.weightKg).toBeLessThanOrEqual(c.type.maxKg + 1e-9);
      expect(c.fillPct).toBeLessThanOrEqual(100);
      expect(c.weightKg).toBeCloseTo(c.goodsKg + c.type.tareKg, 2);
    }
  });
  it("right-sizes: a single small item goes in the smallest box", () => {
    expect(cartonize([item({ l: 5, w: 5, h: 5, kg: 0.2 })]).cartons[0].type.code).toBe("S");
  });
  it("reports oversize items as unpackable instead of dropping them", () => {
    const r = cartonize([item({ l: 200, w: 10, h: 10 }), item({ productId: "ok" })]);
    expect(r.unpackable).toHaveLength(1);
    expect(r.cartons).toHaveLength(1);
  });
  it("splits an overweight quantity across cartons", () => {
    const r = cartonize([item({ quantity: 10, kg: 10, l: 10, w: 10, h: 10 })]);
    expect(r.cartons.length).toBeGreaterThan(1);
    expect(r.cartons.every((c) => c.weightKg <= 30.9)).toBe(true);
    expect(r.cartons.reduce((s, c) => s + c.items[0].quantity, 0)).toBe(10);
  });
  it("ignores zero quantities and is deterministic", () => {
    expect(cartonize([item({ quantity: 0 })]).cartons).toEqual([]);
    const items = [item({ quantity: 7, kg: 1.3 })];
    expect(cartonize(items)).toEqual(cartonize(items));
  });
  it("packs every seeded order's lines", () => {
    const s = getSeed();
    for (const o of s.orders.slice(0, 40)) {
      const items = packItemsFor(o, s.products);
      const r = cartonize(items);
      const packed = r.cartons.flatMap((c) => c.items).reduce((t, x) => t + x.quantity, 0) + r.unpackable.reduce((t, x) => t + x.quantity, 0);
      expect(packed).toBe(items.reduce((t, x) => t + x.quantity, 0));
    }
  });
  it("has carton types in ascending size", () => {
    const v = CARTONS.map((c) => c.l * c.w * c.h);
    expect([...v].sort((a, b) => a - b)).toEqual(v);
  });
});

describe("rate shopping", () => {
  const cartons = [{ weightKg: 2, type: CARTONS[1], hazmat: false }];
  it("sorts by price and flags cheapest and fastest", () => {
    const r = rateShop(cartons, "GA", addr);
    expect(r.length).toBeGreaterThan(3);
    expect(r.map((x) => x.cost)).toEqual([...r.map((x) => x.cost)].sort((a, b) => a - b));
    expect(r.filter((x) => x.cheapest)).toHaveLength(1);
    expect(r.filter((x) => x.fastest)).toHaveLength(1);
    expect(r.find((x) => x.fastest)!.days).toBe(Math.min(...r.map((x) => x.days)));
  });
  it("costs more for longer zones and heavier parcels", () => {
    const near = rateShop(cartons, "MA", addr)[0].cost;
    const far = rateShop(cartons, "NV", addr)[0].cost;
    expect(far).toBeGreaterThan(near);
    expect(rateShop([{ ...cartons[0], weightKg: 15 }], "GA", addr)[0].cost).toBeGreaterThan(rateShop(cartons, "GA", addr)[0].cost);
    expect(zoneFor("GA", { ...addr, state: "GA" })).toBe(2);
    expect(zoneFor("NV", addr)).toBeLessThanOrEqual(8);
  });
  it("hazmat only travels on ground services and adds a surcharge", () => {
    const haz = rateShop([{ ...cartons[0], hazmat: true }], "GA", addr);
    expect(haz.every((x) => x.service === "Ground")).toBe(true);
    const plain = rateShop(cartons, "GA", addr).find((x) => x.carrier === "UPS" && x.service === "Ground")!;
    expect(haz.find((x) => x.carrier === "UPS")!.cost).toBeCloseTo(plain.cost + 12, 2);
  });
  it("drops services that cannot carry the weight and returns nothing for no cartons", () => {
    const heavy = rateShop([{ weightKg: 40, type: CARTONS[3], hazmat: false }], "GA", addr);
    expect(heavy.some((x) => x.carrier === "USPS")).toBe(false);
    expect(rateShop([], "GA", addr)).toEqual([]);
  });
});

describe("labels", () => {
  it("builds valid, injection-safe ZPL with the tracking barcode", () => {
    const z = labelZpl({ from: { name: "Atlanta DC", city: "Atlanta", state: "GA" }, to: { ...addr, name: "Evil^FO0,0^FDX~Co" }, carrier: "UPS", service: "Ground", tracking: "1Z999AA100000001", seq: 1, of: 2, orderId: "SO-1", weightKg: 2.5 });
    expect(z.startsWith("^XA")).toBe(true);
    expect(z.endsWith("^XZ")).toBe(true);
    expect(z).toContain("^BCN");
    expect(z).toContain("1Z999AA100000001");
    expect(z).toContain("Carton 1/2");
    const field = z.split("\n").find((l) => l.includes("Evil"))!;
    expect(field.match(/\^FD/g)).toHaveLength(1);
    expect(field).not.toContain("~");
  });
  it("makes unique, carrier-shaped tracking numbers", () => {
    const a = trackingNumber("UPS", 1), b = trackingNumber("UPS", 2);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^1Z/);
    expect(trackingNumber("FedEx", 5)).toMatch(/^\d{12}$/);
    expect(trackingNumber("USPS", 5)).toMatch(/^9400\d{18}$/);
  });
  it("encodes Code 128 with start, stop and a quiet bar pattern", () => {
    const { encoded, bars, width } = code128Bars("1Z999AA100000001");
    expect(encoded.startsWith("11010010000")).toBe(true); // start code B
    expect(encoded.endsWith("1100011101011")).toBe(true); // stop
    expect(width).toBe(encoded.length);
    expect(bars.every(([, w]) => w >= 1 && w <= 4)).toBe(true);
  });
});

describe("documents escape untrusted text", () => {
  it("escapes HTML in every generated document", () => {
    const evil = `<script>alert(1)</script>"'&`;
    const order = { id: "SO-1", customerName: evil, createdAt: "", shippingAddress: { ...addr, line1: evil } };
    const ship = { id: "SHP-1", carrier: evil, service: evil, cartons: [{ seq: 1, tracking: evil, weightKg: 1, items: [{ sku: evil, productName: evil, quantity: 1 }] }] };
    for (const html of [packingSlipHtml(order, ship), manifestHtml(evil, evil, [{ id: evil, orderId: evil, cartons: ship.cartons }], evil), bolHtml({ id: evil, site: evil, carrier: evil, consignee: { ...addr, name: evil }, cartons: 1, weightKg: 1, orderIds: [evil], dateIso: evil })]) {
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
    }
    expect(escapeHtml(null)).toBe("");
  });
});
