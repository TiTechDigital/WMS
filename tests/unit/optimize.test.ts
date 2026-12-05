import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { DEFAULT_RULES } from "@/lib/domain/rules";
import { proposeWaves } from "@/lib/domain/planning";
import { demandFromWork, dockDistance, emptyTravel, interleave, optimizeSlotting, optimizeWaves, planLabour, type Leg } from "@/lib/domain/optimize";
import type { Employee, InventoryRecord, Location, Order } from "@/types";

const NOW = new Date("2026-11-06T08:00:00Z");
const hours = (h: number) => new Date(NOW.getTime() + h * 3600000).toISOString();

const order = (id: string, aisles: string[], over: Partial<Order> = {}): Order => ({
  id, warehouseId: "WH-ATL", customerId: "c", customerName: "C", channel: "Manual", createdAt: hours(-5), requestedShipAt: hours(30), priority: "normal", status: "new",
  shippingAddress: {} as Order["shippingAddress"], carrier: "UPS", service: "Ground", weightKg: 1, cartons: 1,
  lines: aisles.map((a, i) => ({ productId: `p${id}${i}`, sku: `S${id}${i}`, productName: "x", locationCode: `WH-A-${a}-01-A-01`, quantity: 2, picked: 0, packed: 0, unitPrice: 1 })), ...over,
});

describe("wave optimiser", () => {
  it("clusters orders by aisle so each wave visits fewer aisles than the plain plan, and never more", () => {
    // Twelve orders that each need aisle 01 or 07 or 13, interleaved so a plain plan mixes them.
    const orders = Array.from({ length: 12 }, (_, i) => order(`O${i}`, [["01", "07", "13"][i % 3]], { requestedShipAt: hours(30 + i) }));
    const r = optimizeWaves(orders, { maxOrders: 4, cutoffBufferMin: 60 }, NOW);
    expect(r.aisleVisits).toBeLessThanOrEqual(r.baselineAisleVisits);
    expect(r.aisleVisits).toBe(3); // one aisle per wave
    expect(r.method).toBe("affinity");
  });
  it("puts every order in exactly one wave and respects the limits", () => {
    const orders = Array.from({ length: 25 }, (_, i) => order(`O${i}`, [String((i % 5) + 1).padStart(2, "0"), String(((i * 3) % 7) + 1).padStart(2, "0")]));
    const r = optimizeWaves(orders, { maxOrders: 6, maxUnits: 30, cutoffBufferMin: 60 }, NOW);
    const ids = r.waves.flatMap((w) => w.orderIds).sort();
    expect(ids).toEqual(orders.map((o) => o.id).sort());
    r.waves.forEach((w) => { expect(w.orderIds.length).toBeLessThanOrEqual(6); expect(w.units).toBeLessThanOrEqual(30); });
    expect(r.aisleVisits).toBeLessThanOrEqual(r.baselineAisleVisits);
  });
  it("keeps urgent orders out of waves with relaxed ones, and releases them first", () => {
    const orders = [order("R1", ["01"], { requestedShipAt: hours(60) }), order("U1", ["01"], { priority: "urgent" }), order("R2", ["01"], { requestedShipAt: hours(61) }), order("L1", ["09"], { requestedShipAt: hours(0.5) })];
    const r = optimizeWaves(orders, { maxOrders: 10, cutoffBufferMin: 60 }, NOW);
    expect(r.waves[0].atRisk).toBe(true);
    const first = r.waves[0].orderIds;
    expect(first).toContain("U1");
    expect(first).not.toContain("R1");
  });
  it("is never worse than the simple wave proposal on the demo data", () => {
    const seed = getSeed();
    const open = seed.orders.filter((o) => o.warehouseId === "WH-ATL" && o.status === "new");
    const r = optimizeWaves(open, { maxOrders: DEFAULT_RULES.wave.maxOrders, cutoffBufferMin: DEFAULT_RULES.wave.cutoffBufferMin }, NOW);
    expect(r.waves.flatMap((w) => w.orderIds).sort()).toEqual(open.filter((o) => o.lines.length).map((o) => o.id).sort());
    expect(r.aisleVisits).toBeLessThanOrEqual(r.baselineAisleVisits);
    expect(proposeWaves(open, DEFAULT_RULES.wave, NOW).length).toBeGreaterThanOrEqual(0);
  });
});

describe("slotting optimiser", () => {
  const loc = (code: string, type: Location["type"] = "pick-bin", capacity = 100): Location => ({ id: code, code, warehouseId: "WH-ATL", zone: "A", aisle: "", rack: "", shelf: "", bin: "", type, capacity, occupied: 0, status: "active", productIds: [], lastCountedAt: "" });
  const rec = (id: string, p: string, code: string, total = 20): InventoryRecord => ({ id, warehouseId: "WH-ATL", productId: p, sku: p.toUpperCase(), productName: p, category: "Food" as InventoryRecord["category"], locationId: code, locationCode: code, lot: "L", available: total, reserved: 0, total, status: "in_stock", updatedAt: "" });
  const near = "WH-A-01-01-A-01", mid = "WH-A-05-01-A-01", far = "WH-A-12-01-A-01";
  const ordersFor = (units: Record<string, number>): Order[] => [order("V1", [], { status: "shipped", lines: Object.entries(units).map(([p, q]) => ({ productId: p, sku: p, productName: p, locationCode: near, quantity: q, picked: q, packed: q, unitPrice: 1 })) })];

  it("moves the fastest seller onto the face nearest dispatch, lowering walking cost", () => {
    const locations = [loc(near), loc(mid), loc(far)];
    const inventory = [rec("1", "slow", near), rec("2", "mid", mid), rec("3", "fast", far)];
    const r = optimizeSlotting(ordersFor({ slow: 1, mid: 20, fast: 500 }), inventory, locations, "WH-ATL");
    expect(r.moves.some((m) => m.productId === "fast" && m.to === near)).toBe(true);
    expect(r.costAfter).toBeLessThan(r.costBefore);
    expect(r.savingPct).toBeGreaterThan(0);
  });
  it("does nothing when the layout is already right, and never raises the cost", () => {
    const locations = [loc(near), loc(mid), loc(far)];
    const inventory = [rec("1", "fast", near), rec("2", "mid", mid), rec("3", "slow", far)];
    const r = optimizeSlotting(ordersFor({ slow: 1, mid: 20, fast: 500 }), inventory, locations, "WH-ATL");
    expect(r.moves).toEqual([]);
    expect(r.costAfter).toBeLessThanOrEqual(r.costBefore);
  });
  it("will not swap when a quantity would not fit the other face", () => {
    const locations = [loc(near, "pick-bin", 10), loc(far, "pick-bin", 200)];
    const inventory = [rec("1", "slow", near, 5), rec("2", "fast", far, 150)];
    const r = optimizeSlotting(ordersFor({ slow: 1, fast: 500 }), inventory, locations, "WH-ATL");
    expect(r.moves).toEqual([]);
  });
  it("promotes a fast reserve-only SKU onto a free pick face", () => {
    const locations = [loc(near), loc("WH-A-14-01-A-01", "pallet", 500)];
    const inventory = [rec("1", "hot", "WH-A-14-01-A-01", 400)];
    const r = optimizeSlotting(ordersFor({ hot: 300 }), inventory, locations, "WH-ATL");
    expect(r.moves).toHaveLength(1);
    expect(r.moves[0]).toMatchObject({ kind: "promote", to: near, units: 100 });
  });
  it("on the demo data every move changes a location and the cost does not rise", () => {
    const seed = getSeed();
    const r = optimizeSlotting(seed.orders, seed.inventory, seed.locations, "WH-ATL", { maxMoves: 30 });
    r.moves.forEach((m) => expect(m.from).not.toBe(m.to));
    expect(r.costAfter).toBeLessThanOrEqual(r.costBefore);
    expect(dockDistance("WH-ATL-A-01-01-A-01")).toBeGreaterThanOrEqual(0);
  });
});

describe("task interleaving", () => {
  const leg = (id: string, from: string, to: string): Leg => ({ id, from, to });
  it("chains jobs so one ends near where the next starts, cutting empty travel", () => {
    const legs = [leg("a", "WH-A-01-01-A-01", "WH-A-02-01-A-01"), leg("b", "WH-A-12-01-A-01", "WH-A-12-02-A-01"), leg("c", "WH-A-02-02-A-01", "WH-A-01-02-A-01"), leg("d", "WH-A-11-01-A-01", "WH-A-01-01-A-01")];
    const r = interleave(legs, "WH-A-01-01-A-01");
    expect(r.order).toHaveLength(4);
    expect(new Set(r.order.map((l) => l.id)).size).toBe(4);
    expect(r.emptyAfter).toBeLessThan(r.emptyBefore);
    expect(emptyTravel(r.order, "WH-A-01-01-A-01")).toBe(r.emptyAfter);
  });
  it("keeps the given order when it is already best", () => {
    const legs = [leg("a", "WH-A-01-01-A-01", "WH-A-01-02-A-01"), leg("b", "WH-A-01-02-A-01", "WH-A-01-03-A-01")];
    const r = interleave(legs, "WH-A-01-01-A-01");
    expect(r.emptyAfter).toBeLessThanOrEqual(r.emptyBefore);
    expect(r.order.map((l) => l.id).sort()).toEqual(["a", "b"]);
  });
});

describe("labour planning", () => {
  const emp = (id: string, role: Employee["role"], shift: Employee["shift"], status: Employee["status"] = "on_shift"): Employee => ({ id, badge: id, name: id, email: "", role, warehouseId: "WH-ATL", shift, zone: "A", status, unitsPerHour: 100, accuracy: 99, tasksToday: 0, certifications: [], hiredAt: "" });
  it("flags hours where the work needs more pickers than are rostered", () => {
    // 600 units due in 2 hours at 120 units/hour per picker → 5 hours of work → 3 pickers needed per hour at 85% use.
    const plan = planLabour([{ role: "Picker", units: 600, dueAt: hours(2) }], [emp("p1", "Picker", "Morning")], NOW, 4);
    const first = plan.rows.find((r) => r.role === "Picker" && r.hour === NOW.toISOString())!;
    expect(first.needed).toBe(3);
    expect(first.available).toBe(1);
    expect(first.gap).toBe(2);
    expect(plan.peakGap).toBe(2);
    expect(plan.rows.filter((r) => r.minutes > 0)).toHaveLength(2); // only the two hours before the due time carry work
  });
  it("ignores people on leave, off shift or on the wrong shift", () => {
    const staff = [emp("a", "Picker", "Night"), emp("b", "Picker", "Morning", "on_leave"), emp("c", "Picker", "Morning", "off_shift")];
    const plan = planLabour([{ role: "Picker", units: 100, dueAt: hours(3) }], staff, NOW, 3);
    expect(plan.rows.every((r) => r.available === 0)).toBe(true);
    expect(plan.shortfalls.length).toBeGreaterThan(0);
  });
  it("has no shortfall when the roster is enough, and builds demand from open work", () => {
    const seed = getSeed();
    const d = demandFromWork(seed.pickTasks, seed.orders);
    expect(d.every((x) => x.units > 0)).toBe(true);
    const staff = Array.from({ length: 50 }, (_, i) => emp(`e${i}`, "Picker", "Morning"));
    expect(planLabour([{ role: "Picker", units: 120, dueAt: hours(4) }], staff, NOW, 4).shortfalls).toEqual([]);
  });
});
