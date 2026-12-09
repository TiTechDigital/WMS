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

// ---------------------------------------------------------------------------------------------------------------------------
// More messages, and per-partner variants.
// ---------------------------------------------------------------------------------------------------------------------------

export type MessageType = "ORDERS" | "ORDRSP" | "DESADV" | "INVOIC" | "RECADV" | "CONTRL";

/** The variations retailers' implementation guides differ in. Everything has a standard default; a partner profile overrides only what its guide says. */
export interface Profile {
  version: "D96A" | "D01B";
  /** UNH association-assigned code per message, e.g. { DESADV: "EAN005" }. Empty means none. */
  association: Partial<Record<MessageType, string>>;
  /** Unit of measure code for quantities. */
  unit: string;
  /** Echo the buyer's own article number (PIA+1 BP) on despatch advices. */
  echoBuyerSku: boolean;
  /** Identifier qualifier of the product code on LIN: EN (EAN/GTIN) or UP (UPC). */
  gtinQualifier: string;
}
const ASSOC_96A: Partial<Record<MessageType, string>> = { ORDERS: "EAN008", ORDRSP: "EAN005", DESADV: "EAN005", INVOIC: "EAN008", RECADV: "EAN005" };
export function profileOf(raw: unknown): Profile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Profile>;
  const version = r.version === "D01B" ? "D01B" : "D96A";
  return {
    version,
    association: { ...(version === "D96A" ? ASSOC_96A : {}), ...(r.association ?? {}) },
    unit: typeof r.unit === "string" && /^[A-Z0-9]{1,3}$/.test(r.unit) ? r.unit : "PCE",
    echoBuyerSku: r.echoBuyerSku === true,
    gtinQualifier: typeof r.gtinQualifier === "string" && /^[A-Z]{2}$/.test(r.gtinQualifier) ? r.gtinQualifier : "EN",
  };
}
const unh = (type: MessageType, ref: string, p: Profile) => seg("UNH", ref, [type, "D", p.version.slice(1), "UN", p.association[type] ?? ""]);

export interface Envelope0 { sender: { id: string; qualifier: string }; recipient: { id: string; qualifier: string }; interchangeRef: string; at: Date }
function wrap(e: Envelope0, body: string[], syntax: [string, string] = ["UNOC", "3"]): string {
  return [
    "UNA:+.? '",
    seg("UNB", syntax, [e.sender.id, e.sender.qualifier], [e.recipient.id, e.recipient.qualifier], [stamp(e.at).slice(2, 8), stamp(e.at).slice(8, 12)], e.interchangeRef),
    ...body,
    seg("UNZ", "1", e.interchangeRef),
  ].join("\n") + "\n";
}
const close = (body: string[], ref: string) => [...body, seg("UNT", String(body.length + 1), ref)];
const parties = (i: { buyer: string; supplier: string; deliveryParty?: string }) => [
  ...(i.supplier ? [seg("NAD", "SU", [i.supplier, "", "9"])] : []),
  ...(i.buyer ? [seg("NAD", "BY", [i.buyer, "", "9"])] : []),
  ...(i.deliveryParty ? [seg("NAD", "DP", [i.deliveryParty, "", "9"])] : []),
];

export interface Common extends Envelope0 { messageRef?: string; buyer: string; supplier: string; deliveryParty?: string; profile?: Profile }
export interface LineOut { gtin: string; sku: string; buyerSku?: string; quantity: number; ordered?: number }

/** DESADV with profile variants. buildDesadv above keeps the plain defaults. */
export function buildDesadvP(i: Common & { despatchNumber: string; orderNumber: string; lines: LineOut[] }): string {
  const p = i.profile ?? profileOf({}), ref = i.messageRef ?? "1";
  const body = [unh("DESADV", ref, p), seg("BGM", "351", i.despatchNumber, "9"), seg("DTM", ["137", stamp(i.at), "203"]), seg("DTM", ["11", stamp(i.at), "203"]), seg("RFF", ["ON", i.orderNumber]), ...parties(i), seg("CPS", "1")];
  i.lines.forEach((l, n) => {
    body.push(seg("LIN", String(n + 1), "", [l.gtin || l.sku, l.gtin ? p.gtinQualifier : "SRV"]));
    if (l.sku) body.push(seg("PIA", "5", [l.sku, "SA"]));
    if (p.echoBuyerSku && l.buyerSku) body.push(seg("PIA", "1", [l.buyerSku, "BP"]));
    body.push(seg("QTY", ["12", String(l.quantity), p.unit]));
  });
  body.push(seg("CNT", ["2", String(i.lines.length)]));
  return wrap(i, close(body, ref));
}

/** Order response. `status` 29 = accepted, 27 = not accepted, 4 = changed. */
export function buildOrdrsp(i: Common & { orderNumber: string; status: "accepted" | "rejected" | "changed"; lines: LineOut[] }): string {
  const p = i.profile ?? profileOf({}), ref = i.messageRef ?? "1";
  const code = { accepted: "29", rejected: "27", changed: "4" }[i.status];
  const body = [unh("ORDRSP", ref, p), seg("BGM", "231", i.orderNumber, code), seg("DTM", ["137", stamp(i.at), "203"]), seg("RFF", ["ON", i.orderNumber]), ...parties(i)];
  i.lines.forEach((l, n) => {
    const action = i.status === "rejected" ? "7" : l.quantity === (l.ordered ?? l.quantity) ? "5" : "3";
    body.push(seg("LIN", String(n + 1), action, [l.gtin || l.sku, l.gtin ? p.gtinQualifier : "SRV"]));
    if (l.buyerSku) body.push(seg("PIA", "1", [l.buyerSku, "BP"]));
    body.push(seg("QTY", ["21", String(l.ordered ?? l.quantity), p.unit]));
    body.push(seg("QTY", ["113", String(i.status === "rejected" ? 0 : l.quantity), p.unit]));
  });
  body.push(seg("UNS", "S"), seg("CNT", ["2", String(i.lines.length)]));
  return wrap(i, close(body, ref));
}

export interface InvoiceLineOut { description: string; quantity: number; rate: number; amount: number }
/** Commercial invoice (380). Amounts are in currency units with two decimals. */
export function buildInvoic(i: Common & { number: string; currency: string; periodFrom?: string; periodTo?: string; orderNumbers: string[]; lines: InvoiceLineOut[]; subtotal: number; tax: number; total: number }): string {
  const p = i.profile ?? profileOf({}), ref = i.messageRef ?? "1";
  const d = (iso: string) => iso.replace(/-/g, "").slice(0, 8);
  const n2 = (n: number) => n.toFixed(2);
  const rate = i.subtotal > 0 ? Math.round((i.tax / i.subtotal) * 10000) / 100 : 0;
  const body = [unh("INVOIC", ref, p), seg("BGM", "380", i.number, "9"), seg("DTM", ["137", stamp(i.at).slice(0, 8), "102"])];
  if (i.periodFrom) body.push(seg("DTM", ["167", d(i.periodFrom), "102"]));
  if (i.periodTo) body.push(seg("DTM", ["168", d(i.periodTo), "102"]));
  for (const o of i.orderNumbers.slice(0, 99)) body.push(seg("RFF", ["ON", o]));
  body.push(...parties(i), seg("CUX", ["2", i.currency, "4"]));
  i.lines.forEach((l, n) => {
    body.push(seg("LIN", String(n + 1)), seg("IMD", "F", "", ["", "", "", l.description.slice(0, 35), l.description.slice(35, 70)]), seg("QTY", ["47", String(l.quantity), p.unit]), seg("MOA", ["203", n2(l.amount)]), seg("PRI", ["AAA", n2(l.rate)]));
  });
  body.push(seg("UNS", "S"), seg("MOA", ["79", n2(i.subtotal)]), seg("MOA", ["125", n2(i.subtotal)]), seg("TAX", "7", "VAT", "", "", ["", "", "", String(rate)]), seg("MOA", ["124", n2(i.tax)]), seg("MOA", ["77", n2(i.total)]));
  return wrap(i, close(body, ref));
}

/** Syntax acknowledgement. `error` is an UN/EDIFACT syntax error code (12 invalid value, 13 missing, 29 too many repetitions, ...). */
export function buildContrl(i: Envelope0 & { messageRef?: string; ackRef: string; ackSender: string; ackSenderQualifier: string; ackRecipient: string; ackRecipientQualifier: string; accepted: boolean; error?: string; messageTypes?: { ref: string; type: string; version?: string }[] }): string {
  const ref = i.messageRef ?? "1";
  const body = [seg("UNH", ref, ["CONTRL", "D", "3", "UN"]), seg("UCI", i.ackRef, [i.ackSender, i.ackSenderQualifier], [i.ackRecipient, i.ackRecipientQualifier], i.accepted ? "7" : "4", i.accepted ? "" : i.error || "12")];
  for (const m of i.messageTypes ?? []) body.push(seg("UCM", m.ref, [m.type, "D", m.version ?? "96A", "UN"], i.accepted ? "7" : "4"));
  return wrap(i, close(body, ref), ["UNOC", "3"]);
}

export interface ControlResult { interchangeRef: string; accepted: boolean; error: string }
/** Reads a CONTRL: was the interchange we sent accepted (UCI action 7 or 8) or rejected (4)? */
export function readContrl(segments: Segment[]): ControlResult {
  const uci = segments.find((s) => s.tag === "UCI");
  if (!uci) throw new EdiError("edi_contrl", "A CONTRL needs a UCI segment.");
  const action = uci.elements[3]?.[0] ?? "";
  return { interchangeRef: uci.elements[0]?.[0] ?? "", accepted: action === "7" || action === "8", error: action === "7" || action === "8" ? "" : `Rejected by the partner (syntax error ${uci.elements[4]?.[0] || "unspecified"}).` };
}

export interface RecadvMessage { number: string; despatchRef: string; orderNumber: string; lines: { gtin: string; sku: string; received: number; despatched: number | null }[] }
/** Reads a receiving advice: what the partner says arrived against our DESADV (RFF+DQ) or order (RFF+ON). Quantity 194 is received, 12 is despatched. */
export function readRecadv(segments: Segment[]): RecadvMessage {
  const el = (s: Segment, i: number, j = 0) => s.elements[i]?.[j] ?? "";
  const m: RecadvMessage = { number: "", despatchRef: "", orderNumber: "", lines: [] };
  let line: RecadvMessage["lines"][number] | null = null;
  for (const s of segments) {
    if (s.tag === "BGM") m.number = el(s, 1);
    else if (s.tag === "RFF" && !line) { if (el(s, 0) === "DQ") m.despatchRef = el(s, 0, 1); else if (el(s, 0) === "ON") m.orderNumber = el(s, 0, 1); }
    else if (s.tag === "LIN") { line = { gtin: el(s, 2), sku: "", received: 0, despatched: null }; m.lines.push(line); }
    else if (s.tag === "PIA" && line && el(s, 1, 1) === "SA") line.sku = el(s, 1);
    else if (s.tag === "QTY" && line) {
      const q = Number(el(s, 0, 1).replace(",", "."));
      if (el(s, 0) === "194") line.received = q; else if (el(s, 0) === "12") line.despatched = q;
    }
  }
  if (!m.number) throw new EdiError("edi_recadv", "The receiving advice has no number (BGM element 2).");
  if (!m.despatchRef && !m.orderNumber) throw new EdiError("edi_recadv", "The receiving advice names neither the despatch advice (RFF+DQ) nor the order (RFF+ON).");
  if (!m.lines.length) throw new EdiError("edi_recadv", "The receiving advice has no lines.");
  for (const l of m.lines) if (!Number.isInteger(l.received) || l.received < 0) throw new EdiError("edi_recadv", "A line has no whole received quantity (QTY+194).");
  return m;
}
