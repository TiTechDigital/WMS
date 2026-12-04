import { describe, expect, it } from "vitest";
import { convertUnits, diffInventory, reconcile, toEntries } from "@/lib/domain/ledger";
import type { InventoryRecord } from "@/types";

const rec = (id: string, total: number): InventoryRecord => ({ id, warehouseId: "WH-ATL", sku: "S", lot: "L", locationCode: "A", total, available: total, reserved: 0 }) as InventoryRecord;

describe("diffInventory", () => {
  it("reports changes, new and removed records, ignores unchanged and reservation-only edits", () => {
    const prev = [rec("a", 10), rec("b", 5), rec("c", 7)];
    const next = [rec("a", 12), { ...rec("b", 5), reserved: 2, available: 3 }, rec("d", 4)];
    const d = diffInventory(prev, next);
    expect(d.map((x) => [x.inventoryId, x.delta, x.balance])).toEqual([["a", 2, 12], ["d", 4, 4], ["c", -7, 0]]);
  });
  it("returns nothing for identical snapshots", () => {
    const s = [rec("a", 1)];
    expect(diffInventory(s, [...s])).toEqual([]);
  });
});

describe("ledger replay", () => {
  it("entries added to the baseline reproduce the current balances", () => {
    const base = [rec("a", 10), rec("b", 5)];
    const s1 = [rec("a", 8), rec("b", 5)];
    const s2 = [rec("a", 8), rec("b", 9), rec("c", 3)];
    const meta = { timestamp: "t", reason: "r", ref: "x", actor: "u" };
    const entries = [...toEntries(diffInventory(base, s1), meta, 1), ...toEntries(diffInventory(s1, s2), meta, 2)];
    expect(reconcile(entries, s2, base)).toEqual([]);
    expect(reconcile(entries.slice(1), s2, base)).toEqual(["a"]); // dropping an entry is detected
    expect(entries[0].id).toBe("LG-000001");
  });
});

describe("convertUnits", () => {
  it("converts through eaches both ways", () => {
    expect(convertUnits(2, "CS", "EA", 12, 40)).toBe(24);
    expect(convertUnits(24, "EA", "CS", 12, 40)).toBe(2);
    expect(convertUnits(1, "PLT", "EA", 12, 40)).toBe(480);
    expect(convertUnits(5, "EA", "EA", 12, 40)).toBe(5);
    expect(convertUnits(1, "EA", "CS", 12, 40)).toBeCloseTo(0.0833, 4);
  });
  it("refuses bad inputs", () => {
    expect(convertUnits(-1, "EA", "CS", 12, 40)).toBeNull();
    expect(convertUnits(NaN, "EA", "CS", 12, 40)).toBeNull();
    expect(convertUnits(1, "EA", "CS", 0, 40)).toBeNull();
  });
});

import { afterEach } from "vitest";
import { formatDate, formatDateTime, formatTime, setDisplayTimeZone, getDisplayTimeZone } from "@/lib/format";

describe("display time zone", () => {
  afterEach(() => setDisplayTimeZone("UTC"));
  it("defaults to UTC", () => {
    expect(getDisplayTimeZone()).toBe("UTC");
    expect(formatDateTime("2026-11-06T14:30:00Z")).toBe("06 Nov, 14:30");
  });
  it("shifts clock and calendar day, including across midnight", () => {
    setDisplayTimeZone("America/New_York");
    expect(formatDateTime("2026-11-06T14:30:00Z")).toBe("06 Nov, 09:30"); // EST after DST ends
    expect(formatDateTime("2026-11-06T02:00:00Z")).toBe("05 Nov, 21:00");
    expect(formatDate("2026-11-06T02:00:00Z")).toBe("05 Nov 2026");
    setDisplayTimeZone("Asia/Tokyo");
    expect(formatTime("2026-11-06T20:00:00Z")).toBe("05:00");
    expect(formatDate("2026-11-06T20:00:00Z")).toBe("07 Nov 2026");
  });
  it("applies daylight saving per date and renders midnight as 00:xx", () => {
    setDisplayTimeZone("America/New_York");
    expect(formatTime("2026-07-01T12:00:00Z")).toBe("08:00");
    setDisplayTimeZone("Europe/Rome");
    expect(formatTime("2026-11-06T23:05:00Z")).toBe("00:05");
  });
  it("falls back to UTC for an unknown zone", () => {
    setDisplayTimeZone("Mars/Olympus");
    expect(getDisplayTimeZone()).toBe("UTC");
  });
});
