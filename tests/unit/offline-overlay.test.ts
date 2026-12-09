// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { overlayQueued, type OverlayIds, type OverlayPayload } from "@/lib/offline-overlay";
import { offlineSessionAllowed, offlineMaxMs } from "@/lib/offline-session";
import { enqueue, isQueueable, readQueue, retry, setQueueOwner, mine } from "@/lib/offline-queue";

const ids = (): OverlayIds => ({
  taskIds: new Map([["PT-1", "t1"]]), taskLines: new Map([["PT-1|0", "tl0"], ["PT-1|1", "tl1"]]),
  countIds: new Map([["CC-1", "c1"]]), inboundIds: new Map([["ASN-1", "i1"]]), inboundLineIds: new Map([["ASN-1|SKU-A", "il1"]]),
  locationIds: new Map([["W1", [{ id: "L1", code: "A-01", type: "rack" }, { id: "L2", code: "B-01", type: "rack" }]]]),
  siteIds: new Map([["W1", "s"]]), lpnIds: new Map([["LPN-1", "lp1"]]),
});
const base = (): OverlayPayload => ({
  inventory: [{ id: "r1", warehouseId: "W1", productId: "p1", sku: "SKU-A", productName: "A", category: "general", locationId: "L1", locationCode: "A-01", lot: "", available: 10, reserved: 0, total: 10, status: "available", updatedAt: "x" }] as never,
  locations: [{ id: "L1", occupied: 10 }, { id: "L2", occupied: 0 }] as never,
  orders: [{ id: "O-1", status: "allocated", lines: [{ sku: "SKU-A", locationCode: "A-01", quantity: 2, picked: 0 }] }] as never,
  inbound: [{ id: "ASN-1", warehouseId: "W1", status: "receiving", lines: [{ productId: "p1", sku: "SKU-A", productName: "A", expected: 5, received: 0, damaged: 0 }] }] as never,
  counts: [{ id: "CC-1", status: "in_progress", lines: [{ inventoryId: "r1", counted: undefined }] }] as never,
  products: [{ id: "p1", sku: "SKU-A", name: "A", unitPrice: 3, unitCost: 1 }] as never, adjustments: [] as never, returns: [] as never,
  lpns: [{ id: "LPN-1", locationCode: "A-01", quantity: 5 }] as never,
  pickTasks: [{ id: "PT-1", orderId: "O-1", status: "queued", lines: [{ sku: "SKU-A", locationCode: "A-01", quantity: 2, picked: 0 }, { sku: "SKU-B", locationCode: "A-02", quantity: 1, picked: 0 }] }] as never,
});
const call = (path: string, body: unknown, failed?: string) => ({ id: path, method: "POST", path: `/sites/s${path}`, body, at: 1, locale: "en", failed });

describe("offline overlay", () => {
  it("shows a queued pick as done and completes the task when every line is picked", () => {
    let r = overlayQueued(base(), [call("/pick-tasks/t1/confirm", { lineId: "tl0", quantity: 2 })], ids());
    expect(r.payload.pickTasks[0].lines.map((l) => l.picked)).toEqual([2, 0]);
    expect(r.payload.pickTasks[0].status).toBe("in_progress");
    expect(r.payload.orders[0].status).toBe("picking");
    r = overlayQueued(base(), [call("/pick-tasks/t1/confirm", { lineId: "tl0", quantity: 2 }), call("/pick-tasks/t1/confirm", { lineId: "tl1", quantity: 1 })], ids());
    expect(r.payload.pickTasks[0].status).toBe("completed");
    expect(r.payload.orders[0].status).toBe("packing");
  });
  it("moves stock so the same units are not offered twice", () => {
    const r = overlayQueued(base(), [call("/transfers", { inventoryId: "r1", toLocationId: "L2", quantity: 4, idempotencyKey: "k1k1k1k1" })], ids());
    expect(r.payload.inventory.map((x) => [x.locationId, x.available])).toEqual([["L1", 6], ["L2", 4]]);
    expect(r.payload.locations.map((l) => l.occupied)).toEqual([6, 4]);
    const all = overlayQueued(base(), [call("/transfers", { inventoryId: "r1", toLocationId: "L2", quantity: 10, idempotencyKey: "k1k1k1k1" })], ids());
    expect(all.payload.inventory.map((x) => x.locationId)).toEqual(["L2"]);
  });
  it("books a receipt: lines, stock, status and the quantity already received", () => {
    const r = overlayQueued(base(), [call("/inbound/i1/receive", { idempotencyKey: "k1k1k1k1", lines: [{ lineId: "il1", locationId: "L2", quantity: 5 }] })], ids());
    expect(r.payload.inbound[0].status).toBe("completed");
    expect(r.payload.inventory.find((x) => x.locationId === "L2")?.available).toBe(5);
    expect(r.received.get("ASN-1|SKU-A")).toBe(5);
    const part = overlayQueued(base(), [call("/inbound/i1/receive", { idempotencyKey: "k1k1k1k1", lines: [{ lineId: "il1", locationId: "L2", quantity: 2 }] })], ids());
    expect(part.payload.inbound[0].status).toBe("receiving");
  });
  it("records counted quantities, ignores refused changes, and leaves the base copy alone", () => {
    const b = base();
    const r = overlayQueued(b, [call("/counts/c1/record", { inventoryId: "r1", counted: 7 }), call("/counts/c1/record", { inventoryId: "r1", counted: 99 }, "refused")], ids());
    expect(r.payload.counts[0].lines[0].counted).toBe(7);
    expect(b.counts[0].lines[0].counted).toBeUndefined();
    expect(overlayQueued(b, [], ids()).payload).toBe(b);
  });
});

describe("offline overlay: records made without a connection", () => {
  it("shows a new order, receipt, adjustment and return as soon as they are saved, once", () => {
    const q = [
      call("/orders", { idempotencyKey: "k1k1k1k1", number: "SO-9", customer: "Acme", lines: [{ productId: "p1", quantity: 3 }] }),
      call("/inbound", { idempotencyKey: "k2k2k2k2", number: "ASN-9", poNumber: "PO1", supplier: "Sup", lines: [{ productId: "p1", quantity: 7 }] }),
      call("/adjustments", { idempotencyKey: "k3k3k3k3", kind: "adjustment", inventoryId: "r1", delta: -2, reason: "Damaged goods" }),
      call("/rma", { idempotencyKey: "k4k4k4k4", number: "RMA-9", orderNumber: "SO-1", customer: "Acme", reason: "Defective", lines: [{ productId: "p1", quantity: 1, unitPrice: 3 }] }),
    ];
    const r = overlayQueued(base(), q, ids());
    expect(r.payload.orders[0]).toMatchObject({ id: "SO-9", status: "new", customerName: "Acme", lines: [{ sku: "SKU-A", quantity: 3 }] });
    expect(r.payload.inbound[0]).toMatchObject({ id: "ASN-9", status: "expected", lines: [{ expected: 7 }] });
    expect(r.payload.adjustments[0]).toMatchObject({ status: "pending", before: 10, after: 8 });
    expect(r.payload.returns[0]).toMatchObject({ id: "RMA-9", status: "requested" });
    // once the server list already has the order, it is not shown twice
    const again = overlayQueued({ ...r.payload, orders: r.payload.orders }, [q[0]], ids());
    expect(again.payload.orders.filter((o) => o.id === "SO-9")).toHaveLength(1);
  });
  it("shows a moved pallet in its new place", () => {
    expect(overlayQueued(base(), [call("/lpns/lp1/move", { idempotencyKey: "k5k5k5k5", locationId: "L2" })], ids()).payload.lpns[0].locationCode).toBe("B-01");
  });
});

describe("what may be queued", () => {
  it("accepts keyed creations and absolute values, and nothing without its key", () => {
    expect(isQueueable("POST", "/sites/s/orders", { idempotencyKey: "abcdefgh" })).toBe(true);
    expect(isQueueable("POST", "/sites/s/orders", {})).toBe(false);
    // goods from another site: shipping and receiving carry a key and may wait; creating or cancelling one may not
    expect(isQueueable("POST", "/site-transfers/abc/receive", { idempotencyKey: "abcdefgh" })).toBe(true);
    expect(isQueueable("POST", "/site-transfers/abc/ship", { idempotencyKey: "abcdefgh" })).toBe(true);
    expect(isQueueable("POST", "/site-transfers/abc/receive", {})).toBe(false);
    expect(isQueueable("POST", "/site-transfers/abc/cancel", { idempotencyKey: "abcdefgh" })).toBe(false);
    expect(isQueueable("POST", "/site-transfers", { idempotencyKey: "abcdefgh" })).toBe(false);
    expect(isQueueable("POST", "/sites/s/lpns/x/split", { idempotencyKey: "abcdefgh" })).toBe(true);
    expect(isQueueable("POST", "/sites/s/counts/c/record", {})).toBe(true);
    expect(isQueueable("POST", "/sites/s/orders/o/ship", { idempotencyKey: "abcdefgh" })).toBe(false);
    expect(isQueueable("DELETE", "/sites/s/orders", { idempotencyKey: "abcdefgh" })).toBe(false);
  });
});

describe("offline sign-in rules", () => {
  const now = Date.parse("2026-03-10T12:00:00Z");
  it("reopens only handheld pages, only within the time limit", () => {
    const max = 72 * 3600_000;
    expect(offlineSessionAllowed("2026-03-09T12:00:00Z", "/handheld/pick", now, max)).toBe(true);
    expect(offlineSessionAllowed("2026-03-05T12:00:00Z", "/handheld/pick", now, max)).toBe(false);
    expect(offlineSessionAllowed("2026-03-09T12:00:00Z", "/inventory", now, max)).toBe(false);
    expect(offlineSessionAllowed("2026-03-09T12:00:00Z", "/handheld", now, 0)).toBe(false);
    expect(offlineSessionAllowed("not a date", "/handheld", now, max)).toBe(false);
    expect(offlineSessionAllowed("2026-03-11T12:00:00Z", "/handheld", now, max)).toBe(false);
  });
  it("is 72 hours unless set, and can be turned off", () => {
    expect(offlineMaxMs(undefined)).toBe(72 * 3600_000);
    expect(offlineMaxMs("12")).toBe(12 * 3600_000);
    expect(offlineMaxMs("0")).toBe(0);
  });
});

describe("queue storage", () => {
  beforeEach(() => { localStorage.clear(); setQueueOwner("t:u"); vi.restoreAllMocks(); });
  it("says so when the device cannot keep a change", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(enqueue({ method: "POST", path: "/sites/s/counts/c/record", locale: "en" })).toBe(false);
    expect(readQueue()).toEqual([]);
  });
  it("puts a refused change back in line", () => {
    enqueue({ method: "POST", path: "/sites/s/counts/c/record", locale: "en" });
    localStorage.setItem("wms.offlineQueue", JSON.stringify(readQueue().map((c) => ({ ...c, failed: "refused" }))));
    retry(readQueue()[0].id);
    expect(mine()[0].failed).toBeUndefined();
  });
});
