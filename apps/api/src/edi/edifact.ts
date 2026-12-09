/**
 * EDIFACT reading and writing for the messages retailers actually send a warehouse: ORDERS in, DESADV out.
 * Pure functions, no I/O. Syntax level A/B/C/UNOC characters; the service string advice (UNA) is honoured when present.
 */

export interface Delimiters { component: string; data: string; decimal: string; release: string; terminator: string }
export const DEFAULT_DELIMITERS: Delimiters = { component: ":", data: "+", decimal: ".", release: "?", terminator: "'" };

export interface Segment { tag: string; elements: string[][] }
export class EdiError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export function parseSegments(text: string): { delimiters: Delimiters; segments: Segment[] } {
  let src = text.replace(/^﻿/, "").trimStart();
  let d = DEFAULT_DELIMITERS;
  if (src.startsWith("UNA")) {
    if (src.length < 9) throw new EdiError("edi_syntax", "The UNA service string advice is incomplete.");
    d = { component: src[3], data: src[4], decimal: src[5], release: src[6], terminator: src[8] };
    if (new Set([d.component, d.data, d.release, d.terminator]).size !== 4) throw new EdiError("edi_syntax", "The UNA characters must all differ.");
    src = src.slice(9);
  }
  const segments: Segment[] = [];
  let elements: string[][] = [[""]];
  let escaped = false;
  const flush = () => {
    const tag = elements[0][0].replace(/^[\r\n\s]+/, "");
    if (tag !== "" || elements.length > 1 || elements[0].length > 1) {
      if (!/^[A-Z]{3}$/.test(tag)) throw new EdiError("edi_syntax", `"${tag.slice(0, 12)}" is not a segment tag.`);
      segments.push({ tag, elements: elements.slice(1) });
    }
    elements = [[""]];
  };
  for (const ch of src) {
    if (escaped) { elements[elements.length - 1][elements[elements.length - 1].length - 1] += ch; escaped = false; continue; }
    if (ch === d.release) escaped = true;
    else if (ch === d.terminator) flush();
    else if (ch === d.data) elements.push([""]);
    else if (ch === d.component) elements[elements.length - 1].push("");
    else if (ch === "\r" || ch === "\n") continue;
    else elements[elements.length - 1][elements[elements.length - 1].length - 1] += ch;
  }
  if (escaped) throw new EdiError("edi_syntax", "The message ends with a release character.");
  if (elements.length > 1 || elements[0][0].trim() !== "") throw new EdiError("edi_syntax", "The last segment is missing its terminator.");
  return { delimiters: d, segments };
}

export interface Interchange {
  sender: string; senderQualifier: string; recipient: string; recipientQualifier: string; reference: string; syntax: string;
  messages: { type: string; reference: string; version: string; segments: Segment[] }[];
}

/** Splits an interchange into its messages and checks the envelope: UNB/UNZ references and counts, UNH/UNT references and segment counts. */
export function parseInterchange(text: string): Interchange {
  const { segments } = parseSegments(text);
  const unb = segments[0];
  if (!unb || unb.tag !== "UNB") throw new EdiError("edi_syntax", "An interchange starts with UNB.");
  const unz = segments[segments.length - 1];
  if (!unz || unz.tag !== "UNZ") throw new EdiError("edi_syntax", "An interchange ends with UNZ.");
  const el = (s: Segment, i: number, j = 0) => s.elements[i]?.[j] ?? "";
  const reference = el(unb, 4);
  if (!reference || el(unz, 1) !== reference) throw new EdiError("edi_envelope", "UNB and UNZ carry different interchange references.");
  const out: Interchange = {
    sender: el(unb, 1), senderQualifier: el(unb, 1, 1), recipient: el(unb, 2), recipientQualifier: el(unb, 2, 1), reference, syntax: el(unb, 0),
    messages: [],
  };
  if (!out.sender || !out.recipient) throw new EdiError("edi_envelope", "UNB must name a sender and a recipient.");
  let current: { type: string; reference: string; version: string; segments: Segment[] } | null = null;
  for (const s of segments.slice(1, -1)) {
    if (s.tag === "UNH") {
      if (current) throw new EdiError("edi_envelope", "A message starts before the previous one ended (missing UNT).");
      current = { type: el(s, 1), reference: el(s, 0), version: `${el(s, 1, 1)}${el(s, 1, 2)}`, segments: [s] };
    } else if (s.tag === "UNT") {
      if (!current) throw new EdiError("edi_envelope", "UNT without UNH.");
      current.segments.push(s);
      if (el(s, 1) !== current.reference) throw new EdiError("edi_envelope", "UNT carries a different message reference than UNH.");
      if (Number(el(s, 0)) !== current.segments.length) throw new EdiError("edi_envelope", `UNT says ${el(s, 0)} segments but the message has ${current.segments.length}.`);
      out.messages.push(current);
      current = null;
    } else if (current) current.segments.push(s);
    else throw new EdiError("edi_envelope", `Segment ${s.tag} sits outside any message.`);
  }
  if (current) throw new EdiError("edi_envelope", "The last message has no UNT.");
  if (Number(el(unz, 0)) !== out.messages.length) throw new EdiError("edi_envelope", `UNZ says ${el(unz, 0)} messages but the interchange has ${out.messages.length}.`);
  return out;
}

const dtm = (v: string, format: string): string | null => {
  if (format === "102" && /^\d{8}$/.test(v)) return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  if (format === "203" && /^\d{12}$/.test(v)) return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(8, 10)}:${v.slice(10, 12)}:00`;
  return null;
};

export interface OrdersLine { lineNo: string; gtin: string; sku: string; buyerSku: string; quantity: number; unit: string }
export interface OrdersMessage {
  number: string; documentCode: string; orderDate: string | null; deliveryDate: string | null;
  buyer: string; supplier: string; deliveryParty: string;
  shipTo: { name: string; street: string; city: string; postalCode: string; country: string } | null;
  lines: OrdersLine[];
}

/** Reads an ORDERS message (D.96A / D.01B style): BGM, DTM, NAD, LIN/PIA/QTY. Quantity 21 (ordered); 113 (quantity to be delivered) is accepted too. */
export function readOrders(segments: Segment[]): OrdersMessage {
  const el = (s: Segment, i: number, j = 0) => s.elements[i]?.[j] ?? "";
  const m: OrdersMessage = { number: "", documentCode: "", orderDate: null, deliveryDate: null, buyer: "", supplier: "", deliveryParty: "", shipTo: null, lines: [] };
  let line: OrdersLine | null = null;
  let inLines = false;
  for (const s of segments) {
    if (s.tag === "BGM") { m.documentCode = el(s, 0); m.number = el(s, 1); }
    else if (s.tag === "DTM") {
      const when = dtm(el(s, 0, 1), el(s, 0, 2));
      if (!inLines && when) { if (el(s, 0) === "137") m.orderDate = when; else if (["2", "64", "63"].includes(el(s, 0)) && !m.deliveryDate) m.deliveryDate = when; }
    } else if (s.tag === "NAD" && !inLines) {
      const id = el(s, 1);
      if (el(s, 0) === "BY") m.buyer = id;
      else if (el(s, 0) === "SU") m.supplier = id;
      else if (el(s, 0) === "DP") {
        m.deliveryParty = id;
        const name = [el(s, 3, 0), el(s, 3, 1)].filter(Boolean).join(" ");
        if (name || el(s, 4)) m.shipTo = { name: name || el(s, 4), street: [el(s, 4)].filter(Boolean).join(" "), city: el(s, 5), postalCode: el(s, 7), country: el(s, 8) };
      }
    } else if (s.tag === "LIN") {
      inLines = true;
      line = { lineNo: el(s, 0), gtin: el(s, 2), sku: "", buyerSku: "", quantity: 0, unit: "" };
      m.lines.push(line);
    } else if (s.tag === "PIA" && line) {
      for (const c of s.elements.slice(1)) {
        if (c[1] === "SA") line.sku = line.sku || c[0];
        else if (c[1] === "BP") line.buyerSku = line.buyerSku || c[0];
        else if ((c[1] === "EN" || c[1] === "UP") && !line.gtin) line.gtin = c[0];
      }
    } else if (s.tag === "QTY" && line && ["21", "113"].includes(el(s, 0)) && line.quantity === 0) {
      const q = Number(el(s, 0, 1).replace(",", "."));
      line.quantity = q; line.unit = el(s, 0, 2);
    }
  }
  if (!m.number) throw new EdiError("edi_orders", "The order has no number (BGM element 2).");
  if (!m.lines.length) throw new EdiError("edi_orders", "The order has no lines.");
  for (const l of m.lines) {
    if (!l.gtin && !l.sku) throw new EdiError("edi_orders", `Line ${l.lineNo} names no product (LIN GTIN or PIA supplier article number).`);
    if (!Number.isInteger(l.quantity) || l.quantity < 1) throw new EdiError("edi_orders", `Line ${l.lineNo} has no whole ordered quantity.`);
  }
  return m;
}

const esc = (v: string) => v.replace(/[?+:']/g, (c) => `?${c}`);
const seg = (tag: string, ...elements: (string | string[])[]) => {
  const parts = elements.map((e) => (Array.isArray(e) ? e : [e]).map(esc).join(":"));
  while (parts.length && parts[parts.length - 1] === "") parts.pop();
  return [tag, ...parts].join("+") + "'";
};
const stamp = (d: Date) => d.toISOString().replace(/[-:T]/g, "").slice(0, 12);

export interface DesadvInput {
  sender: { id: string; qualifier: string }; recipient: { id: string; qualifier: string };
  interchangeRef: string; messageRef?: string; despatchNumber: string; orderNumber: string; at: Date;
  buyer: string; supplier: string; deliveryParty: string;
  lines: { gtin: string; sku: string; quantity: number; unit?: string }[];
}

/** Builds a DESADV D.96A (EAN005) interchange: one consignment, one package level, one LIN per product shipped. */
export function buildDesadv(i: DesadvInput): string {
  const body: string[] = [
    seg("UNH", i.messageRef ?? "1", ["DESADV", "D", "96A", "UN", "EAN005"]),
    seg("BGM", "351", i.despatchNumber, "9"),
    seg("DTM", ["137", stamp(i.at), "203"]),
    seg("DTM", ["11", stamp(i.at), "203"]),
    seg("RFF", ["ON", i.orderNumber]),
  ];
  if (i.supplier) body.push(seg("NAD", "SU", [i.supplier, "", "9"]));
  if (i.buyer) body.push(seg("NAD", "BY", [i.buyer, "", "9"]));
  if (i.deliveryParty) body.push(seg("NAD", "DP", [i.deliveryParty, "", "9"]));
  body.push(seg("CPS", "1"));
  i.lines.forEach((l, n) => {
    body.push(seg("LIN", String(n + 1), "", [l.gtin || l.sku, l.gtin ? "EN" : "SRV"]));
    if (l.sku) body.push(seg("PIA", "5", [l.sku, "SA"]));
    body.push(seg("QTY", ["12", String(l.quantity), l.unit || "PCE"]));
  });
  body.push(seg("CNT", ["2", String(i.lines.length)]));
  body.push(seg("UNT", String(body.length + 1), i.messageRef ?? "1"));
  return [
    "UNA:+.? '",
    seg("UNB", ["UNOC", "3"], [i.sender.id, i.sender.qualifier], [i.recipient.id, i.recipient.qualifier], [stamp(i.at).slice(2, 8), stamp(i.at).slice(8, 12)], i.interchangeRef),
    ...body,
    seg("UNZ", "1", i.interchangeRef),
  ].join("\n") + "\n";
}
