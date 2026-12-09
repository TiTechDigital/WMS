import type { FastifyInstance } from "fastify";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { runAsTenant, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";
import { localeOf } from "../i18n.js";
import { adapterFor, type TrackStatus } from "../carriers/index.js";
import { createCarrierService, type CarrierService } from "../carriers/service.js";
import { sendMail, trackingMail } from "../services/mail.js";
import { syncTracking, trackLink } from "../services/tracking-sync.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id, id: Id });
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const secret = () => randomBytes(24).toString("base64url");
/** A parcel's page is refreshed from the carrier at most this often, however many people open it. */
const REFRESH_MINUTES = 10;
const DONE: TrackStatus[] = ["delivered", "returned"];

export function trackingRoutes(app: FastifyInstance, db: Db, carriers: CarrierService = createCarrierService()) {
  /* ───────── staff: the link of one shipment ───────── */
  async function load(tenantId: string, siteId: string, id: string) {
    const s = (await db.query(`SELECT s.id, s.number, s.status, s.track_secret AS secret, s.track_enabled AS enabled, s.carrier, o.ship_to AS "shipTo", t.name AS company,
        (SELECT count(*)::int FROM tracking_subscriptions x WHERE x.shipment_id = s.id) AS subscribers
      FROM shipments s JOIN orders o ON o.id = s.order_id JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1 AND s.tenant_id = $2 AND s.site_id = $3`, [id, tenantId, siteId])).rows[0];
    if (!s) throw notFound("Shipment");
    return s as { id: string; number: string; status: string; secret: string | null; enabled: boolean; carrier: string; shipTo: { email?: string } | null; company: string; subscribers: number };
  }
  const view = (s: Awaited<ReturnType<typeof load>>) => ({ enabled: s.enabled, url: s.secret ? trackLink(s.id, s.secret) : null, subscribers: s.subscribers, customerEmail: s.shipTo?.email ?? null, voided: s.status === "voided" });

  app.get("/sites/:siteId/shipments/:id/tracking-link", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.parse(req.params);
    requireSite(u, siteId);
    return view(await load(u.tenantId, siteId, id));
  });

  /** Creates the link the first time, or changes it: `rotate` makes a new address and kills the old one, `enabled` switches the page on or off. */
  app.post("/sites/:siteId/shipments/:id/tracking-link", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ rotate: z.boolean().optional(), enabled: z.boolean().optional() }).parse(req.body ?? {});
    const s = await load(u.tenantId, siteId, id);
    const fresh = !s.secret || b.rotate;
    await db.query("UPDATE shipments SET track_secret = CASE WHEN $4 THEN $3 ELSE track_secret END, track_enabled = COALESCE($5, track_enabled) WHERE id = $1 AND tenant_id = $2", [id, u.tenantId, secret(), fresh, b.enabled ?? null]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: b.rotate ? "tracking.link_rotated" : b.enabled === false ? "tracking.link_off" : "tracking.link_on", entity: s.number });
    return view(await load(u.tenantId, siteId, id));
  });

  /** Emails the link to the customer. */
  app.post("/sites/:siteId/shipments/:id/tracking-link/send", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ email: z.string().trim().email().max(120), locale: z.enum(["en", "it", "sq"]).optional() }).parse(req.body);
    let s = await load(u.tenantId, siteId, id);
    if (s.status === "voided") throw new HttpError(409, "wrong_status", "These labels are voided; there is nothing to follow.");
    if (!s.secret || !s.enabled) {
      await db.query("UPDATE shipments SET track_secret = COALESCE(track_secret, $3), track_enabled = true WHERE id = $1 AND tenant_id = $2", [id, u.tenantId, secret()]);
      s = await load(u.tenantId, siteId, id);
    }
    const r = await sendMail({ to: b.email, ...trackingMail({ kind: "link", number: s.number, company: s.company, carrier: s.carrier, link: trackLink(s.id, s.secret!), locale: b.locale ?? localeOf(req) }) }, req.log);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "tracking.link_sent", entity: s.number });
    return { sent: r.sent, reason: r.sent ? undefined : r.reason };
  });

  /* ───────── the public page: no account, only the link ───────── */
  async function viaLink(token: string) {
    const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,100})$/.exec(token);
    const l = m ? (await db.query("SELECT * FROM auth_shipment_track($1)", [m[1]])).rows[0] : null;
    if (!l || !l.secret || !same(m![2], l.secret)) throw new HttpError(404, "bad_link", "This tracking link is not valid.");
    if (!l.enabled) throw new HttpError(403, "link_off", "This tracking page has been switched off. Ask the sender for a new link.");
    return l as { id: string; tenant_id: string };
  }
  const P = z.object({ token: z.string().min(40).max(200) });

  app.get("/public/track/:token", async (req, reply) => {
    const l = await viaLink(P.parse(req.params).token);
    reply.header("Cache-Control", "no-store").header("X-Robots-Tag", "noindex, nofollow").header("Referrer-Policy", "no-referrer");
    return runAsTenant(l.tenant_id, async () => {
      // One visitor at a time asks the carrier; the others read what is stored. A carrier that is down never breaks the page.
      const claim = await db.query(`UPDATE shipments SET tracking_checked_at = now() WHERE id = $1 AND tenant_id = $2 AND status = 'labelled' AND carrier_account_id IS NOT NULL
          AND tracking_status NOT IN ('delivered','returned') AND (tracking_checked_at IS NULL OR tracking_checked_at < now() - make_interval(mins => $3)) RETURNING id`, [l.id, l.tenant_id, REFRESH_MINUTES]);
      if (claim.rowCount) await syncTracking(db, carriers, l.tenant_id, l.id, req.log).catch((e) => req.log.warn({ err: (e as Error).message }, "tracking refresh failed"));

      const s = (await db.query(`SELECT s.id, s.number, s.status, s.carrier, s.service, s.transit_days AS "transitDays", s.created_at AS "createdAt", s.tracking_status AS "trackingStatus", s.tracking_checked_at AS "checkedAt",
          s.carrier_account_id AS "accountId", o.number AS "orderNumber", o.ship_to AS "shipTo", t.name AS company
        FROM shipments s JOIN orders o ON o.id = s.order_id JOIN tenants t ON t.id = s.tenant_id WHERE s.id = $1 AND s.tenant_id = $2`, [l.id, l.tenant_id])).rows[0];
      const acct = s.accountId ? (await db.query("SELECT kind, config FROM carrier_accounts WHERE id = $1 AND tenant_id = $2", [s.accountId, l.tenant_id])).rows[0] : null;
      const ad = acct ? adapterFor(acct.kind) : undefined;
      const cartons = (await db.query("SELECT seq, tracking FROM shipment_cartons WHERE shipment_id = $1 ORDER BY seq", [l.id])).rows as { seq: number; tracking: string }[];
      const events = (await db.query(`SELECT tracking, status, description, location, occurred_at AS "occurredAt" FROM tracking_events WHERE shipment_id = $1 ORDER BY occurred_at DESC LIMIT 100`, [l.id])).rows;
      const delivered = events.find((e) => e.status === "delivered")?.occurredAt ?? null;
      const eta = new Date(s.createdAt); eta.setUTCDate(eta.getUTCDate() + (s.transitDays ?? 0));
      const to = s.shipTo as { city?: string; country?: string } | null;
      // The street, name, phone and email of the recipient never leave the server: only the town, so the person can tell it is theirs.
      return {
        company: s.company, number: s.number, order: s.orderNumber, carrier: s.carrier, service: s.service, voided: s.status === "voided",
        status: s.status === "voided" ? "voided" : s.trackingStatus, createdAt: s.createdAt, checkedAt: s.checkedAt,
        estimatedDelivery: s.status === "voided" || delivered || !s.transitDays ? null : eta.toISOString().slice(0, 10), deliveredAt: delivered,
        destination: to ? { city: to.city ?? null, country: to.country ?? null } : null,
        parcels: cartons.map((c) => ({ seq: c.seq, tracking: c.tracking, url: ad && acct ? ad.trackingUrl(acct.config, c.tracking) : null })),
        events, canFollow: !DONE.includes(s.trackingStatus) && s.status === "labelled",
      };
    });
  });

  /** Ask for an email when the parcel moves. Asking twice with the same address changes nothing. */
  app.post("/public/track/:token/subscribe", async (req, reply) => {
    const l = await viaLink(P.parse(req.params).token);
    const b = z.object({ email: z.string().trim().toLowerCase().email().max(120), locale: z.enum(["en", "it", "sq"]).optional() }).parse(req.body);
    const out = await runAsTenant(l.tenant_id, async () => {
      const s = (await db.query("SELECT tracking_status AS st, status FROM shipments WHERE id = $1 AND tenant_id = $2", [l.id, l.tenant_id])).rows[0];
      if (s.status === "voided") throw new HttpError(409, "wrong_status", "This shipment was cancelled; there is nothing to follow.");
      // Most people subscribe once; a few thousand rows on one parcel would be abuse.
      const n = (await db.query("SELECT count(*)::int AS n FROM tracking_subscriptions WHERE shipment_id = $1", [l.id])).rows[0].n as number;
      if (n >= 20) throw new HttpError(429, "too_many_subscribers", "This parcel already has the maximum number of email subscribers.");
      await db.query("INSERT INTO tracking_subscriptions(tenant_id, shipment_id, email, locale, unsub_secret, notified_status) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (shipment_id, email) DO UPDATE SET locale = EXCLUDED.locale", [l.tenant_id, l.id, b.email, b.locale ?? localeOf(req), secret(), s.st]);
      return { subscribed: true };
    });
    return reply.code(201).send(out);
  });

  /** The link at the bottom of every email. */
  app.post("/public/track/:token/unsubscribe", async (req) => {
    const l = await viaLink(P.parse(req.params).token);
    const b = z.object({ sub: z.string().regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,100}$/) }).parse(req.body);
    const [sid, sec] = b.sub.split(".");
    return runAsTenant(l.tenant_id, async () => {
      const r = (await db.query("SELECT unsub_secret AS sec FROM tracking_subscriptions WHERE id = $1 AND shipment_id = $2", [sid, l.id])).rows[0];
      if (r && same(sec, r.sec)) await db.query("DELETE FROM tracking_subscriptions WHERE id = $1 AND shipment_id = $2", [sid, l.id]);
      return { unsubscribed: true }; // the same answer whether or not it existed
    });
  });
}
