import { config } from "../config.js";
import type { Db } from "../db.js";
import { adapterFor, type TrackStatus } from "../carriers/index.js";
import type { CarrierService } from "../carriers/service.js";
import { sendMail, trackingMail } from "./mail.js";
import type { Locale } from "../i18n.js";

export const rank: Record<TrackStatus, number> = { created: 0, in_transit: 1, out_for_delivery: 2, exception: 3, returned: 3, delivered: 4 };
/** The states worth an email; "created" is what the customer already knows. */
const NOTIFY: TrackStatus[] = ["in_transit", "out_for_delivery", "delivered", "exception", "returned"];

export const trackLink = (shipmentId: string, secret: string) => `${config.appUrl}/track/${shipmentId}.${secret}`;

/** Asks the carrier where the parcels are, stores the events, updates the status and emails whoever subscribed. Throws what the carrier throws. */
export async function syncTracking(db: Db, carriers: CarrierService, tenantId: string, id: string, log?: { warn: (o: unknown, m?: string) => void }) {
  const s = (await db.query("SELECT id, carrier_account_id AS \"accountId\", tracking_status AS \"was\" FROM shipments WHERE id = $1 AND tenant_id = $2", [id, tenantId])).rows[0];
  if (!s) return null;
  if (!s.accountId) return { trackingStatus: s.was as TrackStatus, changed: false, manual: true };
  const { adapter, ctx } = await carriers.account(db, tenantId, s.accountId, true);
  const cartons = (await db.query("SELECT tracking FROM shipment_cartons WHERE shipment_id = $1 ORDER BY seq", [id])).rows as { tracking: string }[];
  const last: TrackStatus[] = [];
  for (const c of cartons) {
    const events = await adapter.track(ctx, c.tracking);
    for (const e of events) await db.query("INSERT INTO tracking_events(tenant_id, shipment_id, tracking, status, description, location, occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING", [tenantId, id, c.tracking, e.status, e.description.slice(0, 200), e.location ?? null, e.occurredAt]);
    last.push(events.length ? events[events.length - 1].status : "created");
  }
  const status: TrackStatus = last.length && last.every((x) => x === "delivered") ? "delivered" : last.reduce<TrackStatus>((a, x) => (x !== "delivered" && rank[x] > rank[a] ? x : a), "created");
  await db.query("UPDATE shipments SET tracking_status = $1, tracking_checked_at = now() WHERE id = $2 AND tenant_id = $3", [status, id, tenantId]);
  const changed = status !== s.was;
  if (changed) await notifySubscribers(db, tenantId, id, status, log);
  return { trackingStatus: status, changed, manual: false };
}

/** Emails each subscriber once per new state. The row is claimed before sending, so two syncs at the same moment send one mail. */
export async function notifySubscribers(db: Db, tenantId: string, id: string, status: TrackStatus, log?: { warn: (o: unknown, m?: string) => void }) {
  if (!NOTIFY.includes(status)) return 0;
  const s = (await db.query(`SELECT s.number, s.carrier, s.track_secret AS secret, s.track_enabled AS enabled, t.name AS company FROM shipments s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1 AND s.tenant_id = $2`, [id, tenantId])).rows[0];
  if (!s || !s.secret || !s.enabled) return 0;
  const subs = (await db.query("UPDATE tracking_subscriptions SET notified_status = $3 WHERE shipment_id = $1 AND tenant_id = $2 AND notified_status <> $3 RETURNING id, email, locale, unsub_secret AS \"unsub\"", [id, tenantId, status])).rows as { id: string; email: string; locale: Locale; unsub: string }[];
  for (const sub of subs) {
    const link = trackLink(id, s.secret);
    await sendMail({ to: sub.email, ...trackingMail({ kind: status as "in_transit", number: s.number, company: s.company, carrier: s.carrier, link, unsubscribe: `${link}?u=${sub.id}.${sub.unsub}`, locale: sub.locale }) }, log);
  }
  return subs.length;
}

export { adapterFor };
