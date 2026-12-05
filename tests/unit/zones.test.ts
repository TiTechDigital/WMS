import { describe, expect, it } from "vitest";
import { zoneOfCode } from "@/lib/api-mappers";
import { zonesFor } from "@/lib/domain/zones";
import type { Location, Zone } from "@/types";

describe("zone of a location name", () => {
  it("reads the demo names, docks, staging and floor-plan racks", () => {
    expect(zoneOfCode("ATL-A-01-01-A-01")).toBe("A");
    expect(zoneOfCode("ATL-C-LANE-03")).toBe("C");
    expect(zoneOfCode("ATL-R-STG-02")).toBe("R");
    expect(zoneOfCode("ATL-DOCK-04")).toBe("DK");
    expect(zoneOfCode("PA1-03-02")).toBe("PA");
    expect(zoneOfCode("CR1-10-04")).toBe("CR");
  });
});

describe("zones of a warehouse", () => {
  const base = [{ id: "x-A", warehouseId: "WH-ATL", code: "A", name: "Fast Pick", type: "pick-bin" }] as Zone[];
  it("adds the zones the locations belong to, once", () => {
    const locs = [{ zone: "A", type: "pick-bin" }, { zone: "PA", type: "pick-bin" }, { zone: "PA", type: "pick-bin" }, { zone: "ZZ", type: "pallet" }] as Location[];
    const z = zonesFor(base, locs, "WH-ATL");
    expect(z.map((x) => x.code)).toEqual(["A", "PA", "ZZ"]);
    expect(z[1].name).toBe("Pick Annex");
    expect(z[2].name).toBe("Zone ZZ");
  });
});

import { withProductStatus } from "@/lib/api-mappers";
import type { InventoryRecord, Product } from "@/types";

describe("stock status of a product kept in several places", () => {
  const prod = new Map([["p1", { minStock: 100, maxStock: 1000 } as Product]]);
  const row = (id: string, total: number) => ({ id, productId: "p1", total } as InventoryRecord);
  it("is low only when the places together are below the minimum", () => {
    const ok = withProductStatus([row("a", 60), row("b", 60), row("c", 0)], prod);
    expect(ok.map((r) => r.status)).toEqual(["in_stock", "in_stock", "out_of_stock"]);
    const low = withProductStatus([row("a", 30), row("b", 30)], prod);
    expect(low.map((r) => r.status)).toEqual(["low_stock", "low_stock"]);
  });
});
