import { describe, expect, it } from "vitest";
import { byExpiry, olderStock } from "@/lib/fefo";
import type { InventoryRecord } from "@/types";

const rec = (id: string, p: string, exp: string | undefined, over: Partial<InventoryRecord> = {}) => ({ id, productId: p, expiresAt: exp, available: 10, locationCode: `L-${id}`, ...over }) as unknown as InventoryRecord;
const NOW = new Date("2026-06-01").getTime();

describe("first expired, first out", () => {
  it("orders by expiry with undated stock last", () => {
    expect(byExpiry([rec("a", "p", "2026-09-01"), rec("b", "p", undefined), rec("c", "p", "2026-07-01")]).map((r) => r.id)).toEqual(["c", "a", "b"]);
  });
  it("finds older usable stock of the same product", () => {
    const inv = [rec("a", "p", "2026-09-01"), rec("b", "p", "2026-07-01"), rec("c", "q", "2026-06-10")];
    expect(olderStock("2026-09-01", "p", inv, NOW)?.id).toBe("b");
    expect(olderStock("2026-07-01", "p", inv, NOW)).toBeNull();
    expect(olderStock(undefined, "p", inv, NOW)).toBeNull();
  });
  it("ignores stock that is held, expired, empty or the same day", () => {
    const inv = [rec("held", "p", "2026-06-20", { hold: "quarantine" } as never), rec("gone", "p", "2026-05-01"), rec("empty", "p", "2026-06-20", { available: 0 }), rec("same", "p", "2026-09-01")];
    expect(olderStock("2026-09-01", "p", inv, NOW)).toBeNull();
  });
});
