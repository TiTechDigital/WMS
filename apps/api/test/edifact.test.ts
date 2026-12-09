import { describe, expect, it } from "vitest";
import { buildDesadv, EdiError, parseInterchange, parseSegments, readOrders } from "../src/edi/edifact.js";

const ORDERS = [
  "UNA:+.? '",
  "UNB+UNOC:3+5412345000013:14+4056789000019:14+260301:0830+REF0001'",
  "UNH+1+ORDERS:D:96A:UN:EAN008'",
  "BGM+220+PO-9001+9'",
  "DTM+137:20260301:102'",
  "DTM+2:20260305:102'",
  "NAD+BY+5412345000013::9'",
  "NAD+SU+4056789000019::9'",
  "NAD+DP+5412345000099::9++Store 7 ?+ Co+Via Roma 1+Milano++20100+IT'",
  "LIN+1++4006381333931:EN'",
  "PIA+5+WIDGET-1:SA'",
  "QTY+21:12:PCE'",
  "LIN+2++9999999999994:EN'",
  "QTY+21:3:PCE'",
  "UNS+S'",
  "UNT+14+1'",
  "UNZ+1+REF0001'",
].join("\n");

describe("EDIFACT", () => {
  it("honours release characters and the UNA string", () => {
    const { segments } = parseSegments("UNA:+.? 'FTX+AAI+++It?'s 5?+5 ?? ok'");
    expect(segments[0].elements[3][0]).toBe("It's 5+5 ? ok");
    const odd = parseSegments("UNA;*.! ~ABC*a;b*c!*d~").segments;
    expect(odd[0]).toEqual({ tag: "ABC", elements: [["a", "b"], ["c*d"]] });
  });
  it("reads an ORDERS interchange", () => {
    const ic = parseInterchange(ORDERS);
    expect([ic.sender, ic.recipient, ic.reference, ic.messages.length]).toEqual(["5412345000013", "4056789000019", "REF0001", 1]);
    const o = readOrders(ic.messages[0].segments);
    expect(o.number).toBe("PO-9001");
    expect([o.orderDate, o.deliveryDate]).toEqual(["2026-03-01", "2026-03-05"]);
    expect(o.lines.map((l) => [l.gtin, l.sku, l.quantity])).toEqual([["4006381333931", "WIDGET-1", 12], ["9999999999994", "", 3]]);
    expect(o.shipTo).toMatchObject({ name: "Store 7 + Co", city: "Milano", postalCode: "20100", country: "IT" });
  });
  it("rejects broken envelopes", () => {
    const bad = (t: string) => { try { parseInterchange(t); } catch (e) { return (e as EdiError).code; } return "ok"; };
    expect(bad(ORDERS.replace("UNT+14+1", "UNT+13+1"))).toBe("edi_envelope");
    expect(bad(ORDERS.replace("UNZ+1+REF0001", "UNZ+1+OTHER"))).toBe("edi_envelope");
    expect(bad(ORDERS.replace("UNZ+1", "UNZ+2"))).toBe("edi_envelope");
    expect(bad(ORDERS.replace("UNH+1", "UNH+2"))).toBe("edi_envelope");
    expect(bad(ORDERS.slice(0, -2))).toBe("edi_syntax");
    expect(bad("hello")).toBe("edi_syntax");
    expect(bad(ORDERS.replace(/\nUNH.*\n/, "\n"))).toBe("edi_envelope");
  });
  it("rejects orders without number, lines or whole quantities", () => {
    const run = (t: string) => { try { readOrders(parseInterchange(t).messages[0].segments); } catch (e) { return (e as EdiError).code; } return "ok"; };
    expect(run(ORDERS.replace("QTY+21:12:PCE", "QTY+21:1.5:PCE"))).toBe("edi_orders");
    expect(run(ORDERS.replace("BGM+220+PO-9001+9", "BGM+220++9"))).toBe("edi_orders");
  });
  it("builds a DESADV that parses back with a correct envelope", () => {
    const text = buildDesadv({
      sender: { id: "4056789000019", qualifier: "14" }, recipient: { id: "5412345000013", qualifier: "14" }, interchangeRef: "77", despatchNumber: "PO-9001", orderNumber: "PO-9001",
      at: new Date("2026-03-02T10:15:00Z"), buyer: "5412345000013", supplier: "4056789000019", deliveryParty: "5412345000099",
      lines: [{ gtin: "4006381333931", sku: "WIDGET-1", quantity: 12 }, { gtin: "", sku: "A+B", quantity: 2 }],
    });
    const ic = parseInterchange(text);
    expect(ic.messages[0].type).toBe("DESADV");
    expect(ic.reference).toBe("77");
    const seg = ic.messages[0].segments;
    expect(seg.find((s) => s.tag === "RFF")!.elements[0]).toEqual(["ON", "PO-9001"]);
    expect(seg.filter((s) => s.tag === "QTY").map((s) => s.elements[0][1])).toEqual(["12", "2"]);
    expect(seg.filter((s) => s.tag === "PIA")[1].elements[1][0]).toBe("A+B"); // escaped on the way out, restored on the way in
    expect(text).toContain("DTM+137:202603021015:203'");
  });
});
