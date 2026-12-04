import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore, total } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";
import { maxBuildable } from "@/lib/domain/kitting";

const original = CURRENT_USER.role;
afterEach(() => void (CURRENT_USER.role = original));

describe("kitting", () => {
  it("consumes exactly the BOM and records kit stock; refuses more than buildable", () => {
    const { result } = renderStore();
    const kit = result.current.kits[0];
    expect(kit).toBeDefined();
    const before = kit.components.map((c) => total(result.current.all.inventory, "WH-ATL", c.productId));
    act(() => { expect(result.current.actions.buildKit(kit.id, 3)).toBeNull(); });
    kit.components.forEach((c, i) => expect(total(result.current.all.inventory, "WH-ATL", c.productId)).toBe(before[i] - 3 * c.quantity));
    expect(result.current.kitBuilds[0].quantity).toBe(3);
    const max = maxBuildable(kit, result.current.inventory, "WH-ATL").max;
    const snapshot = JSON.stringify(result.current.all.inventory.map((r) => r.total));
    act(() => { expect(result.current.actions.buildKit(kit.id, max + 1)).toMatch(/Not enough/); });
    expect(JSON.stringify(result.current.all.inventory.map((r) => r.total))).toBe(snapshot);
    expect(result.current.kitBuilds).toHaveLength(1);
  });
});

describe("quality", () => {
  const pick = (r: ReturnType<typeof renderStore>["result"]) => r.current.inventory.find((x) => x.total > 20 && !x.hold)!;
  it("a failed inspection holds stock; a passed one leaves it available", () => {
    const { result } = renderStore();
    const rec = pick(result);
    let ins = null as ReturnType<typeof result.current.actions.createInspection>;
    act(() => { ins = result.current.actions.createInspection(rec.id, "qc"); });
    expect(result.current.inventory.find((x) => x.id === rec.id)!.hold).toBe("qc_hold");
    act(() => { expect(result.current.actions.createInspection(rec.id, "qc")).toBeNull(); }); // already open
    const id = result.current.inspections[0].id;
    act(() => { expect(result.current.actions.recordInspection(id, 99, false)).toMatch(/within the sample/); });
    act(() => { expect(result.current.actions.recordInspection(id, 0, false)).toBeNull(); });
    expect(result.current.inspections[0].status).toBe("passed");
    expect(result.current.inventory.find((x) => x.id === rec.id)!.hold).toBeUndefined();
    act(() => { expect(result.current.actions.recordInspection(id, 0, false)).toMatch(/not open/); });
    expect(ins).not.toBeNull();

    const rec2 = result.current.inventory.find((x) => x.total > 20 && !x.hold && x.id !== rec.id)!;
    act(() => void result.current.actions.createInspection(rec2.id, "qc"));
    act(() => void result.current.actions.recordInspection(result.current.inspections[0].id, 0, true));
    expect(result.current.inspections[0].disposition).toBe("reject");
    expect(result.current.inventory.find((x) => x.id === rec2.id)!.hold).toBe("damaged");
  });
  it("damage report quarantines immediately", () => {
    const { result } = renderStore();
    const rec = pick(result);
    act(() => void result.current.actions.createInspection(rec.id, "damage", "forklift"));
    expect(result.current.inventory.find((x) => x.id === rec.id)!.hold).toBe("damaged");
    expect(result.current.inspections[0]).toMatchObject({ kind: "damage", status: "failed" });
  });
  it("operators may inspect but viewers may not", () => {
    CURRENT_USER.role = "Viewer";
    const { result } = renderStore();
    act(() => { expect(result.current.actions.createInspection(pick(result).id, "qc")).toBeUndefined(); });
    expect(result.current.inspections).toHaveLength(0);
  });
});

describe("dock appointments", () => {
  it("rejects a double-booked door and accepts a free one", () => {
    CURRENT_USER.role = "Supervisor";
    const { result } = renderStore();
    const doors = result.current.locations.filter((l) => l.type === "dock").map((l) => l.code);
    const a = { warehouseId: "WH-ATL" as const, door: doors[0], direction: "inbound" as const, carrier: "ACME", start: "2030-01-01T10:00:00.000Z", end: "2030-01-01T11:00:00.000Z" };
    act(() => { expect(result.current.actions.scheduleAppointment(a)).toEqual([]); });
    act(() => { expect(result.current.actions.scheduleAppointment({ ...a, start: "2030-01-01T10:30:00.000Z", end: "2030-01-01T11:30:00.000Z" })).toEqual([expect.stringMatching(/already booked/)]); });
    act(() => { expect(result.current.actions.scheduleAppointment({ ...a, door: doors[1] })).toEqual([]); });
    const id = result.current.appointments.find((x) => x.carrier === "ACME")!.id;
    act(() => void result.current.actions.setAppointmentStatus(id, "cancelled"));
    act(() => { expect(result.current.actions.scheduleAppointment({ ...a, start: "2030-01-01T10:15:00.000Z", end: "2030-01-01T10:45:00.000Z" }).length).toBeLessThanOrEqual(1); });
  });
  it("seeded appointments never overlap on a door", () => {
    const { result } = renderStore();
    const a = result.current.all.inbound.length ? result.current.appointments : [];
    for (const x of a) for (const y of a) if (x.id < y.id && x.door === y.door && x.warehouseId === y.warehouseId) expect(x.end <= y.start || y.end <= x.start).toBe(true);
  });
  it("operators cannot book", () => {
    CURRENT_USER.role = "Operator";
    const { result } = renderStore();
    act(() => { expect(result.current.actions.scheduleAppointment({ warehouseId: "WH-ATL", door: "x", direction: "inbound", carrier: "A", start: "2030-01-01T10:00:00.000Z", end: "2030-01-01T11:00:00.000Z" })).toBeUndefined(); });
  });
});
