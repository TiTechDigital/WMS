import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { holdFor, judge, samplingPlan } from "@/lib/domain/quality";
import { conflicts, crossDockMatches, overlaps, suggestDoor, validateAppointment } from "@/lib/domain/dock";
import { maxBuildable, planBuild } from "@/lib/domain/kitting";
import type { DockAppointment, InboundShipment, Kit, Order } from "@/types";

describe("sampling and judgement", () => {
  it("scales the sample with lot size and never exceeds it", () => {
    expect(samplingPlan(10)).toEqual({ sampleSize: 3, acceptNumber: 0 });
    expect(samplingPlan(2).sampleSize).toBe(2);
    expect(samplingPlan(100000)).toEqual({ sampleSize: 32, acceptNumber: 3 });
    expect(samplingPlan(0).sampleSize).toBe(0);
    let prev = 0;
    for (const n of [5, 40, 100, 400, 1000, 5000]) { const p = samplingPlan(n).sampleSize; expect(p).toBeGreaterThanOrEqual(prev); prev = p; }
  });
  it("passes at the accept number, fails above it, critical always fails", () => {
    expect(judge(8, 1, 1, false)).toEqual({ passed: true, disposition: "release" });
    expect(judge(8, 1, 2, false).passed).toBe(false);
    expect(judge(8, 1, 2, false).disposition).toBe("quarantine");
    expect(judge(8, 1, 5, false).disposition).toBe("reject");
    expect(judge(8, 1, 0, true)).toEqual({ passed: false, disposition: "reject" });
    expect(() => judge(8, 1, 9, false)).toThrow();
    expect(() => judge(8, 1, 1.5, false)).toThrow();
  });
  it("maps dispositions to holds", () => {
    expect(holdFor("release", "qc")).toBe("available");
    expect(holdFor("quarantine", "qc")).toBe("qc_hold");
    expect(holdFor("reject", "qc")).toBe("damaged");
    expect(holdFor("quarantine", "damage")).toBe("damaged");
  });
});

const apt = (o: Partial<DockAppointment> = {}): DockAppointment => ({ id: "A1", warehouseId: "WH-ATL", door: "ATL-DOCK-01", direction: "inbound", carrier: "UPS", start: "2026-11-06T10:00:00Z", end: "2026-11-06T11:00:00Z", status: "scheduled", ...o });
describe("dock appointments", () => {
  it("overlap is exclusive at the boundary", () => {
    expect(overlaps(apt(), apt({ start: "2026-11-06T11:00:00Z", end: "2026-11-06T12:00:00Z" }))).toBe(false);
    expect(overlaps(apt(), apt({ start: "2026-11-06T10:30:00Z", end: "2026-11-06T12:00:00Z" }))).toBe(true);
  });
  it("conflicts only on the same door, site and live bookings", () => {
    const cand = apt({ id: "B", start: "2026-11-06T10:30:00Z", end: "2026-11-06T11:30:00Z" });
    expect(conflicts([apt()], cand)).toHaveLength(1);
    expect(conflicts([apt({ door: "ATL-DOCK-02" })], cand)).toHaveLength(0);
    expect(conflicts([apt({ status: "cancelled" })], cand)).toHaveLength(0);
    expect(conflicts([apt({ warehouseId: "WH-DAL" })], cand)).toHaveLength(0);
    expect(conflicts([apt()], apt())).toHaveLength(0); // editing itself
  });
  it("validates window, door, carrier and long slots", () => {
    const doors = ["ATL-DOCK-01"];
    expect(validateAppointment([], apt(), doors)).toEqual([]);
    expect(validateAppointment([], apt({ end: "2026-11-06T09:00:00Z" }), doors)).toContain("End must be after start.");
    expect(validateAppointment([], apt({ end: "2026-11-06T16:00:00Z" }), doors).join()).toMatch(/limited/);
    expect(validateAppointment([], apt({ door: "X" }), doors)).toContain("Unknown dock door.");
    expect(validateAppointment([], apt({ carrier: " " }), doors)).toContain("Carrier is required.");
    expect(validateAppointment([apt({ id: "Z" })], apt({ id: "N" }), doors).join()).toMatch(/already booked/);
  });
  it("suggests the first free door or null", () => {
    const doors = ["D1", "D2"];
    expect(suggestDoor([apt({ door: "D1" })], doors, "WH-ATL", apt().start, apt().end)).toBe("D2");
    expect(suggestDoor([apt({ door: "D1" }), apt({ id: "x", door: "D2" })], doors, "WH-ATL", apt().start, apt().end)).toBeNull();
  });
});

const order = (id: string, priority: Order["priority"], need: number, req = "2026-11-08T00:00:00Z") => ({ id, priority, requestedShipAt: req, status: "allocated", backorder: [{ productId: "p1", sku: "S1", quantity: need }] }) as unknown as Order;
const asn = (id: string, expected: number, received = 0, status = "expected") => ({ id, status, lines: [{ productId: "p1", sku: "S1", expected, received, damaged: 0 }] }) as unknown as InboundShipment;
describe("cross-dock matching", () => {
  it("serves urgent first and never over-allocates incoming stock or order need", () => {
    const m = crossDockMatches([asn("A", 10), asn("B", 5)], [order("O-low", "low", 20), order("O-urg", "urgent", 12)]);
    expect(m[0].orderId).toBe("O-urg");
    expect(m.filter((x) => x.orderId === "O-urg").reduce((s, x) => s + x.quantity, 0)).toBe(12);
    expect(m.reduce((s, x) => s + x.quantity, 0)).toBe(15);
    expect(m.filter((x) => x.asnId === "A").reduce((s, x) => s + x.quantity, 0)).toBeLessThanOrEqual(10);
  });
  it("ignores completed ASNs, received quantity and orders with no shortage", () => {
    expect(crossDockMatches([asn("A", 10, 0, "completed")], [order("O", "high", 5)])).toEqual([]);
    expect(crossDockMatches([asn("A", 10, 10)], [order("O", "high", 5)])).toEqual([]);
    expect(crossDockMatches([asn("A", 10)], [{ ...order("O", "high", 5), backorder: undefined }])).toEqual([]);
  });
});

describe("kitting", () => {
  const s = getSeed();
  const ids = [...new Set(s.inventory.filter((r) => r.warehouseId === "WH-ATL" && !r.hold && r.available > 30).map((r) => r.productId))].slice(0, 2);
  const comp = (id: string, q: number) => ({ productId: id, sku: s.products.find((p) => p.id === id)!.sku, quantity: q });
  const kit: Kit = { id: "k", sku: "KIT-1", name: "Kit", components: [comp(ids[0], 2), comp(ids[1], 3)] };
  it("max buildable is limited by the scarcest component", () => {
    const r = maxBuildable(kit, s.inventory, "WH-ATL");
    expect(r.max).toBeGreaterThan(0);
    expect(kit.components.map((c) => c.sku)).toContain(r.limiting);
    expect(planBuild(kit, r.max, s.inventory, "WH-ATL")).not.toBeNull();
    expect(planBuild(kit, r.max + 1, s.inventory, "WH-ATL")).toBeNull();
  });
  it("draws exactly the BOM quantity from available records", () => {
    const d = planBuild(kit, 4, s.inventory, "WH-ATL")!;
    for (const c of kit.components) expect(d.filter((x) => x.productId === c.productId).reduce((t, x) => t + x.take, 0)).toBe(c.quantity * 4);
    for (const x of d) expect(x.take).toBeLessThanOrEqual(s.inventory.find((r) => r.id === x.recordId)!.available);
  });
  it("rejects non-positive or fractional quantities", () => {
    for (const q of [0, -1, 1.5]) expect(planBuild(kit, q, s.inventory, "WH-ATL")).toBeNull();
  });
});
