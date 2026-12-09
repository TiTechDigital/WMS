import { randomInt } from "node:crypto";
import { audit } from "../audit.js";
import { withTx, type Db, type Tx } from "../db.js";
import {
  buildContrl, buildDesadvP, buildInvoic, buildOrdrsp, EdiError, parseInterchange, profileOf, readContrl, readOrders, readRecadv,
  type Envelope0, type MessageType, type OrdersMessage, type Segment,
} from "../edi/edifact.js";
import { HttpError } from "../errors.js";
import { emit } from "./automation.js";
import { createOrder, resolveLines } from "./intake.js";

export interface Partner {
  id: string; name: string; partner_id: string; partner_qualifier: string; our_id: string; our_qualifier: string; site_id: string; customer: string;
  send_desadv: boolean; send_ordrsp: boolean; send_invoic: boolean; send_contrl: boolean; active: boolean;
  transport: "api" | "sftp" | "as2"; transport_config: Record<string, unknown>; secrets_enc: string | null; partner_cert: string | null; our_cert: string | null; profile: unknown;
}

const refNow = () => String(Date.now()).slice(-9) + String(randomInt(100, 1000));
const envelope = (p: Partner, ref: string): Envelope0 => ({ sender: { id: p.our_id, qualifier: p.our_qualifier }, recipient: { id: p.partner_id, qualifier: p.partner_qualifier }, interchangeRef: ref, at: new Date() });

/** Puts an outgoing interchange in the partner's outbox. How it travels (API pick-up, SFTP file, AS2 post) depends on the partner's transport. */
export async function queueOut(tx: Tx, p: Partner, type: MessageType, orderNumber: string | null, build: (env: Envelope0, ref: string) => string): Promise<string> {
  const ref = refNow();
  const raw = build(envelope(p, ref), ref);
  await tx.query(
    "INSERT INTO edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref, status, order_number, raw) VALUES ($1,$2,'out',$3,$4,'pending',$5,$6)",
    [(await tx.query<{ tenant_id: string }>("SELECT tenant_id FROM edi_partners WHERE id = $1", [p.id])).rows[0].tenant_id, p.id, type, ref, orderNumber, raw]);
  return ref;
}

interface Intent { type: string; ref: string }

/** Everything that can be read from an interchange once the trading partner is known. Throws HttpError for anything that must be refused. */
export async function ediInboundHandler(db: Db, tenantId: string, text: string, label: string, opts: { viaPartnerId?: string } = {}) {
  const sender = /UNB\+[^+]*\+([^:+']+)/.exec(text)?.[1];
  const guess = sender ? (await db.query<Partner>("SELECT * FROM edi_partners WHERE tenant_id = $1 AND partner_id = $2", [tenantId, sender])).rows[0] : undefined;
  let ic;
  try { ic = parseInterchange(text); } catch (e) {
    if (e instanceof EdiError) {
      if (guess?.active && guess.send_contrl) await nack(db, tenantId, guess, text, e.code === "edi_syntax" ? "12" : "13");
      throw new HttpError(422, e.code, e.message);
    }
    throw e;
  }
  const partner = guess ?? undefined;
  if (!partner) throw new HttpError(422, "unknown_partner", `No trading partner is set up with the id ${ic.sender}.`);
  if (!partner.active) throw new HttpError(403, "partner_off", `Trading partner ${partner.name} is switched off.`);
  if (opts.viaPartnerId && opts.viaPartnerId !== partner.id) throw new HttpError(422, "wrong_partner", `The interchange comes from ${partner.name}, not from the partner this channel belongs to.`);
  if (ic.recipient !== partner.our_id) throw new HttpError(422, "wrong_recipient", `This interchange is addressed to ${ic.recipient}, not to ${partner.our_id}.`);
  if (!ic.messages.length) throw new HttpError(422, "edi_empty", "The interchange has no messages.");
  const unsupported = ic.messages.find((m) => !["ORDERS", "RECADV", "CONTRL"].includes(m.type));
  if (unsupported) throw new HttpError(422, "edi_unsupported", `Message type ${unsupported.type || "(none)"} is not supported. Supported: ORDERS, RECADV, CONTRL.`);

  const refs = ic.messages.map((m) => `${ic.reference}#${m.reference}`);
  const seen = await db.query("SELECT 1 FROM edi_messages WHERE tenant_id = $1 AND partner_id = $2 AND direction = 'in' AND interchange_ref = ANY($3::text[]) AND status <> 'error'", [tenantId, partner.id, refs]);
  if (seen.rowCount) return { duplicate: true, interchange: ic.reference, partner: partner.name, orders: [] as string[], types: [] as string[] };

  const orders: string[] = [];
  const parsedOrders: OrdersMessage[] = [];
  const intents: Intent[] = [];
  try {
    await withTx(db, async (tx) => {
      for (const [i, m] of ic.messages.entries()) {
        if (m.type === "ORDERS") {
          const o = readOrders(m.segments);
          parsedOrders.push(o);
          await createOrder(tx, { tenantId, label }, {
            siteId: partner.site_id, number: o.number, customer: partner.customer || partner.name, partnerId: partner.id,
            shipTo: o.shipTo && o.shipTo.name && o.shipTo.street && o.shipTo.city && o.shipTo.postalCode && o.shipTo.country.length === 2
              ? { name: o.shipTo.name, street1: o.shipTo.street, city: o.shipTo.city, postalCode: o.shipTo.postalCode, country: o.shipTo.country.toUpperCase() } : undefined,
            lines: o.lines.map((l) => ({ gtin: l.gtin || undefined, sku: l.sku || undefined, buyerSku: l.buyerSku || undefined, quantity: l.quantity })),
          });
          orders.push(o.number);
          await store(tx, tenantId, partner.id, "ORDERS", refs[i], "processed", o.number, text);
          intents.push({ type: "ORDERS", ref: o.number });
          if (partner.send_ordrsp) await queueOrdrsp(tx, partner, o, "accepted");
        } else if (m.type === "RECADV") {
          const r = readRecadv(m.segments);
          const note = await applyRecadv(tx, tenantId, partner, r);
          await store(tx, tenantId, partner.id, "RECADV", refs[i], "processed", r.orderNumber || r.despatchRef, text, note);
          intents.push({ type: "RECADV", ref: r.number });
        } else {
          const c = readContrl(m.segments);
          const out = (await tx.query<{ id: string }>("SELECT id FROM edi_messages WHERE tenant_id = $1 AND partner_id = $2 AND direction = 'out' AND interchange_ref = $3", [tenantId, partner.id, c.interchangeRef])).rows[0];
          if (out) await tx.query("UPDATE edi_messages SET status = $2, last_error = $3 WHERE id = $1", [out.id, c.accepted ? "acked" : "nacked", c.accepted ? null : c.error]);
          await store(tx, tenantId, partner.id, "CONTRL", refs[i], "processed", null, text, out ? null : "Refers to an interchange we did not send.");
          intents.push({ type: "CONTRL", ref: c.interchangeRef });
        }
      }
      await audit(tx, { tenantId, action: "edi.received", entity: partner.name, details: { interchange: ic.reference, orders, types: intents.map((x) => x.type) } });
      // Syntax acknowledgement for what we understood (never for a CONTRL itself).
      if (partner.send_contrl && ic.messages.some((m) => m.type !== "CONTRL")) {
        const types = ic.messages.filter((m) => m.type !== "CONTRL").map((m) => ({ ref: m.reference, type: m.type, version: m.version.slice(1) }));
        await queueOut(tx, partner, "CONTRL", null, (env, ref) => buildContrl({ ...env, messageRef: ref.slice(-6), ackRef: ic.reference, ackSender: ic.sender, ackSenderQualifier: ic.senderQualifier, ackRecipient: ic.recipient, ackRecipientQualifier: ic.recipientQualifier, accepted: true, messageTypes: types }));
      }
    });
  } catch (e) {
    const message = e instanceof EdiError || e instanceof HttpError ? e.message : "The message could not be processed.";
    const syntax = e instanceof EdiError;
    await db.query(
      "INSERT INTO edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref, status, raw, error) VALUES ($1,$2,'in',$3,$4,'error',$5,$6)",
      [tenantId, partner.id, ic.messages[0].type, refs[0], text, message]).catch(() => undefined);
    // Tell the partner: an ORDRSP "not accepted" for an order we understood but could not take, and a CONTRL either way.
    await withTx(db, async (tx) => {
      if (!syntax && partner.send_ordrsp) for (const m of ic.messages.filter((x) => x.type === "ORDERS")) { try { await queueOrdrsp(tx, partner, readOrders(m.segments), "rejected"); } catch { /* unreadable order: nothing to answer */ } }
      if (partner.send_contrl) {
        await queueOut(tx, partner, "CONTRL", null, (env, ref) => buildContrl({ ...env, messageRef: ref.slice(-6), ackRef: ic.reference, ackSender: ic.sender, ackSenderQualifier: ic.senderQualifier, ackRecipient: ic.recipient, ackRecipientQualifier: ic.recipientQualifier, accepted: !syntax, error: syntax ? "13" : undefined }));
      }
    }).catch(() => undefined);
    if (e instanceof EdiError) throw new HttpError(422, e.code, e.message);
    throw e;
  }
  return { duplicate: false, interchange: ic.reference, partner: partner.name, orders, types: intents.map((x) => x.type) };
}

async function nack(db: Db, tenantId: string, p: Partner, text: string, error: string) {
  const ref = /UNB\+[^+]*\+[^+]*\+[^+]*\+[^+]*\+([^+']+)/.exec(text)?.[1] ?? "0";
  await withTx(db, (tx) => queueOut(tx, p, "CONTRL", null, (env, r) => buildContrl({ ...env, messageRef: r.slice(-6), ackRef: ref, ackSender: p.partner_id, ackSenderQualifier: p.partner_qualifier, ackRecipient: p.our_id, ackRecipientQualifier: p.our_qualifier, accepted: false, error }))).catch(() => undefined);
  void tenantId;
}

async function store(tx: Tx, tenantId: string, partnerId: string, type: string, ref: string, status: string, orderNumber: string | null, raw: string, note: string | null = null) {
  await tx.query(
    "INSERT INTO edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref, status, order_number, raw, processed_at, last_error) VALUES ($1,$2,'in',$3,$4,$5,$6,$7,now(),$8)",
    [tenantId, partnerId, type, ref, status, orderNumber, raw, note]);
}

async function queueOrdrsp(tx: Tx, p: Partner, o: OrdersMessage, status: "accepted" | "rejected" | "changed") {
  await queueOut(tx, p, "ORDRSP", o.number, (env, ref) => buildOrdrsp({
    ...env, messageRef: ref.slice(-6), profile: profileOf(p.profile), orderNumber: o.number, status, buyer: o.buyer || p.partner_id, supplier: o.supplier || p.our_id, deliveryParty: o.deliveryParty,
    lines: o.lines.map((l) => ({ gtin: l.gtin, sku: l.sku, buyerSku: l.buyerSku, quantity: l.quantity })),
  }));
}

/** The partner says what arrived. Compared with what our despatch advice said; differences are kept with the message and sent out as an event. */
async function applyRecadv(tx: Tx, tenantId: string, p: Partner, r: ReturnType<typeof readRecadv>): Promise<string | null> {
  const des = (await tx.query<{ id: string; raw: string; order_number: string }>(
    "SELECT id, raw, order_number FROM edi_messages WHERE tenant_id = $1 AND partner_id = $2 AND direction = 'out' AND message_type = 'DESADV' AND (order_number = $3 OR order_number = $4) ORDER BY created_at DESC LIMIT 1",
    [tenantId, p.id, r.despatchRef, r.orderNumber])).rows[0];
  const sent = new Map<string, number>();
  if (des) {
    try {
      let code = "";
      for (const s of parseInterchange(des.raw).messages[0].segments) {
        if (s.tag === "LIN") code = s.elements[2]?.[0] ?? "";
        else if (s.tag === "QTY" && s.elements[0]?.[0] === "12") sent.set(code, (sent.get(code) ?? 0) + Number(s.elements[0][1]));
      }
    } catch { /* an unreadable stored advice just means nothing to compare with */ }
  }
  const diffs: string[] = [];
  for (const l of r.lines) {
    const key = l.gtin || l.sku;
    const expected = l.despatched ?? sent.get(key) ?? null;
    if (expected !== null && expected !== l.received) diffs.push(`${key}: sent ${expected}, received ${l.received}`);
  }
  const note = diffs.length ? `Discrepancies: ${diffs.join("; ")}` : null;
  if (des) await tx.query("UPDATE edi_messages SET status = 'acked' WHERE id = $1 AND status IN ('sent','pending')", [des.id]);
  await emit(tx, tenantId, "edi.recadv", { partner: p.name, receivingAdvice: r.number, order: des?.order_number ?? (r.orderNumber || r.despatchRef), discrepancies: diffs, lines: r.lines });
  await audit(tx, { tenantId, action: "edi.recadv", entity: r.number, details: { partner: p.name, discrepancies: diffs.length } });
  return note;
}

/**
 * When an order that came in by EDI ships, queues the despatch advice for its partner. Lines are reported the way the partner ordered them:
 * their GTIN, in their units (a case GTIN of 12 ships as cases). Call inside the shipping transaction.
 */
export async function queueDesadv(tx: Tx, tenantId: string, orderNumber: string, shipped: { sku: string; quantity: number }[]) {
  const row = (await tx.query<Partner & { raw: string }>(
    `SELECT p.*, m.raw FROM edi_messages m JOIN edi_partners p ON p.id = m.partner_id
      WHERE m.tenant_id = $1 AND m.direction = 'in' AND m.message_type = 'ORDERS' AND m.status = 'processed' AND m.order_number = $2 ORDER BY m.created_at DESC LIMIT 1`, [tenantId, orderNumber])).rows[0];
  if (!row || !row.send_desadv || !row.active) return false;
  let order: OrdersMessage;
  try { order = readOrders(parseInterchange(row.raw).messages.find((m) => readOrders(m.segments).number === orderNumber)!.segments); } catch { return false; }
  const left = new Map<string, number>();
  for (const s of shipped) left.set(s.sku, (left.get(s.sku) ?? 0) + s.quantity);
  if (!left.size) return false;
  const resolved = await resolveLines(tx, tenantId, order.lines.map((l) => ({ gtin: l.gtin || undefined, sku: l.sku || undefined, buyerSku: l.buyerSku || undefined, quantity: l.quantity })), row.id).catch(() => null);
  const lines: { gtin: string; sku: string; buyerSku: string; quantity: number }[] = [];
  order.lines.forEach((l, i) => {
    const r = resolved?.[i];
    if (!r) return;
    const have = left.get(r.sku) ?? 0;
    const units = Math.min(have, l.quantity * r.unitsPer);
    const qty = Math.floor(units / r.unitsPer);
    if (qty < 1) return;
    left.set(r.sku, have - qty * r.unitsPer);
    lines.push({ gtin: l.gtin || r.barcode || "", sku: r.sku, buyerSku: l.buyerSku, quantity: qty });
  });
  if (!lines.length) return false;
  await queueOut(tx, row, "DESADV", orderNumber, (env, ref) => buildDesadvP({ ...env, messageRef: ref.slice(-6), profile: profileOf(row.profile), despatchNumber: orderNumber, orderNumber, buyer: order.buyer || row.partner_id, supplier: order.supplier || row.our_id, deliveryParty: order.deliveryParty, lines }));
  return true;
}

/** When an invoice is issued to a customer that is a trading partner with invoicing on, queues the INVOIC. */
export async function queueInvoic(tx: Tx, tenantId: string, inv: { number: string; customer: string; periodFrom: string; periodTo: string; lines: { description: string; quantity: number; rate: number; amount: number }[]; subtotal: number; tax: number; total: number; orderNumbers: string[] }) {
  const partners = (await tx.query<Partner>("SELECT * FROM edi_partners WHERE tenant_id = $1 AND active AND send_invoic AND COALESCE(NULLIF(customer, ''), name) = $2", [tenantId, inv.customer])).rows;
  for (const p of partners) {
    await queueOut(tx, p, "INVOIC", inv.number, (env, ref) => buildInvoic({ ...env, messageRef: ref.slice(-6), profile: profileOf(p.profile), number: inv.number, currency: "EUR", periodFrom: inv.periodFrom, periodTo: inv.periodTo, orderNumbers: inv.orderNumbers, buyer: p.partner_id, supplier: p.our_id, lines: inv.lines, subtotal: inv.subtotal, tax: inv.tax, total: inv.total }));
  }
  return partners.length;
}

export type { Segment };
