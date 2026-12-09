import { createHmac } from "node:crypto";
import { promises as dns } from "node:dns";
import { listTenantIds, runAsTenant, type Db, type Tx } from "../db.js";

export const EVENTS = ["pick_task.created", "pick_line.confirmed", "order.created", "order.cancelled", "order.shipped", "inbound.created", "edi.recadv", "dock.booked", "dock.no_show", "dock.detention", "transfer.shipped", "transfer.received", "test"] as const;
export type AutomationEvent = (typeof EVENTS)[number];
/** Wait before attempt 2, 3, ...; after the last one the delivery is marked failed. */
export const BACKOFF_SECONDS = [30, 120, 600, 3600, 21600];
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length + 1;

/** Queues an event for every active endpoint that asked for it. Call it inside the transaction that made the change. */
export async function emit(db: Db | Tx, tenantId: string, event: AutomationEvent, payload: Record<string, unknown>): Promise<number> {
  const r = await db.query(
    `INSERT INTO automation_deliveries(tenant_id, endpoint_id, event, payload)
     SELECT tenant_id, id, $2, $3::jsonb FROM automation_endpoints WHERE tenant_id = $1 AND active AND $2 = ANY(events)`,
    [tenantId, event, JSON.stringify({ event, at: new Date().toISOString(), ...payload })]);
  return r.rowCount ?? 0;
}

/** `sha256=<hex>` over "<timestamp>.<body>". The receiver recomputes it with its copy of the secret and rejects old timestamps. */
export const sign = (secret: string, timestamp: string, body: string) => "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

const isPrivateV4 = (h: string) => { const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h); if (!m) return false; const [a, b] = [Number(m[1]), Number(m[2])]; return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168); };
/** Addresses a server must never be pointed at: itself, link-local (cloud metadata lives there), and "any". */
export const isForbiddenAddress = (ip: string) => /^127\./.test(ip) || /^169\.254\./.test(ip) || /^0\./.test(ip) || ip === "::1" || ip === "::" || /^fe80:/i.test(ip) || /^::ffff:(127|169\.254|0)\./i.test(ip);

/** Returns why an address may not be used, or null when it may. The name is looked up here so a name that points at the server itself is refused too. */
export async function checkEndpointUrl(raw: string, lookup: (host: string) => Promise<string[]> = async (h) => (await dns.lookup(h, { all: true })).map((a) => a.address)): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return "That is not a web address."; }
  if (u.username || u.password) return "The address must not contain a user name or password.";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol === "http:" && !isPrivateV4(host)) return "Use https, or http only for an address on your own network (such as 192.168.1.20).";
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Use an https address.";
  if (isForbiddenAddress(host)) return "That address is not allowed.";
  if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
    let ips: string[];
    try { ips = await lookup(host); } catch { return "That name could not be found."; }
    if (ips.some(isForbiddenAddress)) return "That address is not allowed.";
  }
  return null;
}

export type Post = (url: string, headers: Record<string, string>, body: string) => Promise<number>;
const realPost: Post = async (url, headers, body) => (await fetch(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(5000) })).status;

/** Sends what is due. A 2xx answer finishes a delivery; anything else is retried later, and given up on after the last attempt. */
export async function dispatchDue(db: Db, opts: { post?: Post; lookup?: (host: string) => Promise<string[]>; limit?: number } = {}): Promise<number> {
  let sent = 0;
  for (const t of await listTenantIds(db)) sent += await runAsTenant(t, () => dispatchForTenant(db, t, opts));
  return sent;
}

async function dispatchForTenant(db: Db, tenantId: string, opts: { post?: Post; lookup?: (host: string) => Promise<string[]>; limit?: number }): Promise<number> {
  const post = opts.post ?? realPost;
  const due = (await db.query(
    `UPDATE automation_deliveries d SET attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
     FROM automation_endpoints e
     WHERE d.tenant_id = $2 AND d.id IN (SELECT id FROM automation_deliveries WHERE status = 'pending' AND tenant_id = $2 AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED) AND e.id = d.endpoint_id
     RETURNING d.id, d.attempts, d.event, d.payload, e.url, e.secret, e.active`, [opts.limit ?? 20, tenantId])).rows;
  for (const d of due) {
    let error: string | null = null;
    try {
      error = !d.active ? "The endpoint is switched off." : await checkEndpointUrl(d.url, opts.lookup);
      if (!error) {
        const body = JSON.stringify(d.payload), ts = String(Math.floor(Date.now() / 1000));
        const status = await post(d.url, { "content-type": "application/json", "x-stokka-event": d.event, "x-stokka-delivery": d.id, "x-stokka-timestamp": ts, "x-stokka-signature": sign(d.secret, ts, body) }, body);
        if (status < 200 || status >= 300) error = `The receiver answered ${status}.`;
      }
    } catch (e) { error = (e as Error).message.slice(0, 200); }
    if (!error) await db.query("UPDATE automation_deliveries SET status = 'delivered', delivered_at = now(), last_error = NULL WHERE id = $1", [d.id]);
    else if (d.attempts >= MAX_ATTEMPTS) await db.query("UPDATE automation_deliveries SET status = 'failed', last_error = $2 WHERE id = $1", [d.id, error]);
    else await db.query("UPDATE automation_deliveries SET last_error = $2, next_attempt_at = now() + make_interval(secs => $3) WHERE id = $1", [d.id, error, BACKOFF_SECONDS[d.attempts - 1]]);
  }
  return due.length;
}

/** Lines of a pick task as automation needs them: where to go and how many, by the reservation id a confirmation must quote. */
export async function taskLines(db: Db | Tx, orderId: string) {
  return (await db.query(
    `SELECT r.id AS "lineId", p.sku, lo.code AS location, r.quantity, r.picked_qty AS picked
       FROM reservations r JOIN order_lines l ON l.id = r.order_line_id JOIN inventory i ON i.id = r.inventory_id JOIN products p ON p.id = i.product_id JOIN locations lo ON lo.id = i.location_id
      WHERE l.order_id = $1 ORDER BY lo.code, p.sku, r.id`, [orderId])).rows;
}
