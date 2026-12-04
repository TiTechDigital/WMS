import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";
import type { Shipment } from "@/types";

const original = CURRENT_USER.role;
afterEach(() => void (CURRENT_USER.role = original));
const rate = { carrier: "UPS", service: "Ground", cost: 12.5, days: 5 };
const carton = [{ cartonCode: "M", weightKg: 2, items: [{ productId: "p", sku: "S", productName: "P", quantity: 1 }] }];

describe("shipments in the store", () => {
  it("creates one live shipment per order with unique tracking, then voids it", () => {
    const { result } = renderStore();
    const o = result.current.orders[0];
    let sh: Shipment | null = null;
    act(() => { sh = result.current.actions.createShipment(o.id, rate, [...carton, ...carton]) as Shipment | null; });
    expect(sh).not.toBeNull();
    const made = result.current.shipments[0];
    expect(made.cartons.map((c) => c.tracking)).toHaveLength(2);
    expect(new Set(made.cartons.map((c) => c.tracking)).size).toBe(2);
    expect(result.current.orders.find((x) => x.id === o.id)!.trackingNumber).toBe(made.cartons[0].tracking);
    act(() => { expect(result.current.actions.createShipment(o.id, rate, carton)).toBeNull(); });
    expect(result.current.shipments).toHaveLength(1);
    act(() => void result.current.actions.voidShipment(made.id));
    expect(result.current.shipments[0].status).toBe("voided");
    expect(result.current.orders.find((x) => x.id === o.id)!.trackingNumber).toBeUndefined();
    act(() => { expect(result.current.actions.createShipment(o.id, rate, carton)).not.toBeNull(); });
  });
  it("refuses empty cartons, unknown orders, and viewers", () => {
    const { result } = renderStore();
    act(() => { expect(result.current.actions.createShipment("nope", rate, carton)).toBeNull(); });
    act(() => { expect(result.current.actions.createShipment(result.current.orders[0].id, rate, [])).toBeNull(); });
    CURRENT_USER.role = "Viewer";
    act(() => { expect(result.current.actions.createShipment(result.current.orders[0].id, rate, carton)).toBeUndefined(); });
    expect(result.current.shipments).toHaveLength(0);
  });
});
