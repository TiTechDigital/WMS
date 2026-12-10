import { describe, expect, it } from "vitest";
import { addElement, clampToPage, defaultDesign, designIssues, duplicateElements, elementAt, elementsIn, fromBounds, boundsOf, makeElement, moveElements, removeElements, reorder, resizePage, rotateElements, snapToGuides, LIMITS, updateElements, type DesignElement } from "@/lib/design";

const base = () => defaultDesign("location");

describe("editing", () => {
  it("makes valid elements of every type for labels and documents", () => {
    for (const kind of ["location", "packing_slip"] as const) {
      for (const type of ["text", "barcode", "box", "table"] as const) {
        if (type === "table" && kind === "location") continue;
        let d = defaultDesign(kind);
        d = addElement(d, makeElement(d, type));
        expect(designIssues(d), `${kind}/${type}`).toEqual([]);
      }
    }
    const d = defaultDesign("item");
    expect(makeElement(d, "rfid")).toMatchObject({ type: "rfid" });
    expect(makeElement(d, "text", { field: "sku" })).toMatchObject({ text: "{sku}" });
  });
  it("stops at the element limit", () => {
    let d = { ...base(), elements: [] as DesignElement[] };
    for (let i = 0; i < LIMITS.elements + 5; i++) d = addElement(d, makeElement(d, "box"));
    expect(d.elements).toHaveLength(LIMITS.elements);
  });
  it("moves, removes and respects locks", () => {
    let d = base();
    const id = d.elements[0].id;
    d = moveElements(d, [id], 2, 3);
    expect(d.elements[0].x).toBeCloseTo(5.75); 
    d = updateElements(d, [id], { locked: true });
    expect(moveElements(d, [id], 10, 10).elements[0].x).toBe(d.elements[0].x);
    expect(removeElements(d, [id]).elements.some((e) => e.id === id)).toBe(true);
    expect(removeElements(updateElements(d, [id], { locked: false }), [id]).elements.some((e) => e.id === id)).toBe(false);
  });
  it("duplicates with new ids", () => {
    const d = base();
    const { design, ids } = duplicateElements(d, d.elements);
    expect(design.elements).toHaveLength(d.elements.length * 2);
    expect(new Set(design.elements.map((e) => e.id)).size).toBe(design.elements.length);
    expect(ids).toHaveLength(d.elements.length);
    expect(designIssues(design)).toEqual([]);
  });
  it("reorders", () => {
    const d = defaultDesign("lpn");
    const first = d.elements[0].id, last = d.elements[d.elements.length - 1].id;
    expect(reorder(d, [first], "front").elements.at(-1)!.id).toBe(first);
    expect(reorder(d, [last], "back").elements[0].id).toBe(last);
    expect(reorder(d, [first], "forward").elements[1].id).toBe(first);
    expect(reorder(d, [d.elements[1].id], "backward").elements[0].id).toBe(d.elements[1].id);
    expect(reorder(d, [last], "forward").elements.at(-1)!.id).toBe(last);
  });
  it("rotates and maps a dragged box back to the element", () => {
    let d = base();
    const id = d.elements[1].id; // barcode
    d = rotateElements(d, [id], 90);
    const e = d.elements.find((x) => x.id === id)!;
    expect(e.rotation).toBe(90);
    const b = boundsOf(e);
    expect(fromBounds(e, b)).toEqual({ x: e.x, y: e.y, w: (e as unknown as { w: number }).w, h: (e as unknown as { h: number }).h });
    expect(rotateElements(d, [id], -90).elements.find((x) => x.id === id)!.rotation).toBe(0);
    expect(rotateElements(rotateElements(d, [id], -90), [id], -90).elements.find((x) => x.id === id)!.rotation).toBe(270);
  });
  it("selects by area and by point, top first", () => {
    const d = defaultDesign("lpn");
    expect(elementsIn(d, { x: 0, y: 0, w: 100, h: 20 })).toContain(d.elements[1].id);
    expect(elementsIn(d, { x: 0, y: 140, w: 5, h: 5 })).toEqual([]);
    const over = { ...d, elements: [...d.elements, { id: "top", type: "box", x: 5, y: 11, w: 20, h: 5, thickness: 1 } as DesignElement] };
    expect(elementAt(over, 6, 12)).toBe("top");
    expect(elementAt(over, 99, 149)).toBeNull();
  });
  it("snaps to edges, centres and neighbours", () => {
    const r = snapToGuides({ x: 49.2, y: 10, w: 10, h: 5 }, [{ x: 0, y: 30, w: 20, h: 5 }], { w: 100, h: 50 }, 1);
    expect(r.dx).toBeCloseTo(0.8); // centre of the page is x=50, the box's left edge... its centre 54.2 is far, left edge 49.2 snaps to 50
    expect(r.guides.find((g) => g.axis === "x")?.at).toBe(50);
    expect(snapToGuides({ x: 30, y: 10, w: 10, h: 5 }, [], { w: 100, h: 50 }, 1)).toMatchObject({ dx: 0, dy: 0, guides: [] });
  });
  it("resizes the page, optionally scaling the layout, and keeps things inside", () => {
    const d = defaultDesign("location");
    const s = resizePage(d, 50, 25, true);
    expect(s.page).toEqual({ w: 50, h: 25 });
    expect((s.elements[1] as unknown as { w: number }).w).toBeLessThan((d.elements[1] as unknown as { w: number }).w);
    expect(designIssues(s)).toEqual([]);
    const small = clampToPage(resizePage(d, 40, 20));
    const b = boundsOf(small.elements[1]);
    expect(b.x).toBeGreaterThanOrEqual(0); // too wide to fit, so it starts at the edge
    const t = boundsOf(clampToPage(resizePage({ ...d, elements: [{ id: "q", type: "box", x: 90, y: 40, w: 8, h: 8, thickness: 1 }] }, 50, 25)).elements[0]);
    expect([t.x, t.y]).toEqual([42, 17]);
  });
});
