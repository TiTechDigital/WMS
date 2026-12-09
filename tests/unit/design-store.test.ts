import { beforeEach, describe, expect, it } from "vitest";
import { createDesign, defaultDesignFor, deleteDesign, duplicateDesign, makeDefault, reloadDesigns, saveDesign } from "@/lib/design-store";
import { zplWith } from "@/lib/label-store";
import { defaultDesign, SAMPLE_FIELDS, type Design } from "@/lib/design";
import { defaultTemplate } from "@/lib/label-template";
import { documentData } from "@/hooks/use-order-document";

const list = async () => { await reloadDesigns(); };

describe("design store (demo mode, kept in the browser)", () => {
  beforeEach(async () => { localStorage.clear(); await list(); });

  it("the first design of a kind becomes the one printed, and labels use it", async () => {
    expect(defaultDesignFor("lpn")).toBeNull();
    expect(zplWith({}, "lpn", SAMPLE_FIELDS.lpn, () => "STANDARD")).toBe("STANDARD");
    const d: Design = { ...defaultDesign("lpn"), name: "Mine" };
    d.elements = [{ id: "a", type: "text", x: 5, y: 5, w: 60, h: 8, text: "MINE {id}", size: 5 }];
    await createDesign("lpn", "Mine", d);
    expect(defaultDesignFor("lpn")?.name).toBe("Mine");
    expect(zplWith({}, "lpn", SAMPLE_FIELDS.lpn, () => "STANDARD")).toContain("MINE LPN-000123");
  });

  it("a design that cannot print falls back instead of sending a wrong label", async () => {
    const d = defaultDesign("location");
    d.elements = [{ id: "a", type: "barcode", x: 5, y: 5, w: 40, h: 10, symbology: "ean13", data: "{code}" }];
    await createDesign("location", "EAN", d);
    expect(zplWith({}, "location", { code: "NOT-DIGITS" }, () => "STANDARD")).toBe("STANDARD");
  });

  it("refuses invalid designs and duplicate names", async () => {
    await expect(createDesign("lpn", "Bad", { ...defaultDesign("lpn"), page: { w: 1, h: 1 } })).rejects.toThrow(/page must/);
    await createDesign("lpn", "A", defaultDesign("lpn"));
    await expect(createDesign("lpn", "A", defaultDesign("lpn"))).rejects.toThrow(/already exists/);
  });

  it("changes the default, duplicates and deletes with a successor", async () => {
    const a = await createDesign("item", "A", defaultDesign("item"));
    const b = await createDesign("item", "B", { ...defaultDesign("item"), name: "B" });
    expect(defaultDesignFor("item")).not.toBeNull();
    await makeDefault(b);
    expect(defaultDesignFor("item")?.name).toBe("B");
    const c = await duplicateDesign(a);
    expect(c).not.toBe(a);
    await deleteDesign(b);
    await list();
    expect(defaultDesignFor("item")).not.toBeNull();
    await saveDesign(a, "A2", { ...defaultDesign("item"), name: "A2" });
    await list();
  });

  it("shows an old-style design converted, and keeps printing with it", async () => {
    localStorage.setItem("wms.labelTemplates", JSON.stringify({ location: defaultTemplate("location") }));
    await list();
    expect(defaultDesignFor("location")?.version).toBe(2);
    expect(zplWith({}, "location", SAMPLE_FIELDS.location, () => "STANDARD")).toContain("^FDATL-A-01-01-A-01");
    // saving over it creates a real design and takes over
    await saveDesign("legacy-location", "New", { ...defaultDesign("location"), name: "New" });
    expect(defaultDesignFor("location")?.name).toBe("New");
  });
});

describe("order documents", () => {
  it("builds the fields and rows a document prints", () => {
    const o = { id: "SO-1", customerName: "Acme", createdAt: "2026-12-01T10:00:00Z", carrier: "UPS", service: "Ground", cartons: 2, weightKg: 5, notes: "Fragile", shippingAddress: { line1: "Via Roma 1", city: "Novara", state: "NO", postalCode: "28100", country: "IT" }, lines: [{ sku: "A", productName: "Thing", locationCode: "A-1", quantity: 4, picked: 3 }] };
    const sh = { id: "SHP-1", createdAt: "2026-12-02T09:30:00Z", carrier: "DHL", service: "Express", cartons: [{ weightKg: 2.5, tracking: "T1" }, { weightKg: 1.25, tracking: "T2" }] };
    const d = documentData(o as never, sh as never, "Co", "Site");
    expect(d.fields).toMatchObject({ order: "SO-1", carrier: "DHL", tracking: "T1, T2", parcels: "2", weightKg: "3.75", docNumber: "SHP-1", totalUnits: "4", date: "2026-12-02" });
    expect(d.fields.shipTo).toBe("Acme\nVia Roma 1\n28100 Novara NO\nIT");
    expect(d.rows).toEqual([expect.objectContaining({ line: 1, sku: "A", quantity: 4, shipped: 4 })]);
    expect(documentData(o as never, undefined, "Co", "Site").rows![0].shipped).toBe(3); // not shipped yet: what was picked
  });
});
