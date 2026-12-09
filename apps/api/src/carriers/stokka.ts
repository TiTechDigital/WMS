import { money, need, needSender } from "./common.js";
import { easypost } from "./easypost.js";
import { sendcloud } from "./sendcloud.js";
import { CarrierError, type AdapterContext, type CarrierAdapter, type CreatedShipment, type Rate, type ServicePoint, type ServicePointQuery, type ShipmentRequest, type TrackEvent } from "./types.js";

/**
 * Stokka Shipping: the company ships through Stokka's own EasyPost and Sendcloud accounts and pays Stokka. The company enters no keys.
 * The service injects the platform keys and the company's terms into the context; everything is priced in euro as carrier cost x (1 + markup) + a fee per parcel.
 */
export interface Terms { markupPct: number; labelFee: number }
export interface PlatformKeys { easypostKey?: string; sendcloudPublic?: string; sendcloudSecret?: string; usdToEur?: number }
const PREFIX = { ep: easypost, sc: sendcloud } as const;
type P = keyof typeof PREFIX;

function sub(ctx: AdapterContext, p: P): AdapterContext | null {
  const k = (ctx.config.platform ?? {}) as PlatformKeys;
  if (p === "ep") return k.easypostKey ? { ...ctx, config: { ...ctx.config, labelFormat: "pdf" }, credentials: { apiKey: k.easypostKey } } : null;
  return k.sendcloudPublic && k.sendcloudSecret ? { ...ctx, credentials: { publicKey: k.sendcloudPublic, secretKey: k.sendcloudSecret } } : null;
}
const terms = (ctx: AdapterContext): Terms => (ctx.config.terms ?? { markupPct: 15, labelFee: 0.25 }) as Terms;
const toEur = (ctx: AdapterContext, p: P, amount: number, currency: string) => {
  const c = currency.toUpperCase();
  if (c === "EUR") return amount;
  if (c === "USD" && p === "ep") return amount * (((ctx.config.platform ?? {}) as PlatformKeys).usdToEur ?? 0.92);
  throw new CarrierError(`The carrier priced in ${c}, which Stokka Shipping cannot convert yet.`);
};
const price = (t: Terms, cost: number, parcels: number) => money(cost * (1 + t.markupPct / 100) + t.labelFee * parcels);

/** Carriers Stokka connects directly (the customer's own contract). They are never sold through the aggregators. */
const DIRECT = /^(ups|fedex|gls|brt|bartolini|dhl[ _]?express)/i;

interface Priced { rate: Rate; p: P; cost: number; price: number; inner: string }
async function priced(ctx: AdapterContext, req: ShipmentRequest): Promise<Priced[]> {
  const t = terms(ctx);
  const out: Priced[] = [];
  await Promise.all((Object.keys(PREFIX) as P[]).map(async (p) => {
    const c = sub(ctx, p);
    if (!c) return;
    try {
      for (const r of await PREFIX[p].rates(c, req)) {
        if (DIRECT.test(r.serviceName)) continue;
        let cost: number; try { cost = money(toEur(ctx, p, r.cost, r.currency)); } catch { continue; }
        out.push({ p, inner: r.service, cost, price: price(t, cost, req.parcels.length), rate: { ...r, service: `${p}:${r.service}`, cost: price(t, cost, req.parcels.length), currency: "EUR", estimated: r.estimated || r.currency.toUpperCase() !== "EUR" } });
      }
    } catch { /* one aggregator being down must not hide the other's prices */ }
  }));
  return out.sort((a, b) => a.price - b.price);
}
const split = (service: string): [P, string] => { const m = /^(ep|sc):(.+)$/.exec(service); if (!m) throw new CarrierError("Pick a service from the list first.", 422); return [m[1] as P, m[2]]; };

export const stokka: CarrierAdapter = {
  kind: "stokka", label: "Stokka Shipping", canVoid: true, fields: [],
  validate(config, credentials) { need(credentials, []); needSender(config); },
  async test(ctx) {
    const on = (Object.keys(PREFIX) as P[]).filter((p) => sub(ctx, p));
    if (!on.length) return { ok: false, message: "Stokka Shipping is not switched on for this server yet." };
    for (const p of on) { const r = await PREFIX[p].test(sub(ctx, p)!); if (!r.ok) return { ok: false, message: r.message }; }
    return { ok: true, message: "Stokka Shipping is ready." };
  },
  async rates(ctx, req) { return (await priced(ctx, req)).map((x) => x.rate); },
  async servicePoints(ctx, q: ServicePointQuery): Promise<ServicePoint[]> {
    const c = sub(ctx, "sc");
    if (!c) throw new CarrierError("Pickup points need Sendcloud, which is not switched on for this server.", 422);
    return sendcloud.servicePoints!(c, q);
  },
  async create(ctx, req): Promise<CreatedShipment> {
    const [p, inner] = split(req.service ?? "");
    const hit = (await priced(ctx, req)).find((x) => x.p === p && x.inner === inner);
    if (!hit) throw new CarrierError("That service is no longer offered. Get the prices again.", 422);
    const c = sub(ctx, p)!;
    const made = await PREFIX[p].create(c, { ...req, service: inner });
    return { ...made, carrierShipmentId: `${p}:${made.carrierShipmentId}`, cost: hit.price, currency: "EUR", providerCost: hit.cost, provider: p === "ep" ? "easypost" : "sendcloud" };
  },
  async void(ctx, s) {
    const [p, id] = split(s.carrierShipmentId);
    const c = sub(ctx, p);
    if (!c) throw new CarrierError("Stokka Shipping is not switched on for this server.");
    await PREFIX[p].void(c, { ...s, carrierShipmentId: id });
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    for (const p of Object.keys(PREFIX) as P[]) {
      const c = sub(ctx, p); if (!c) continue;
      try { const e = await PREFIX[p].track(c, tracking); if (e.length) return e; } catch { /* try the other one */ }
    }
    return [];
  },
  trackingUrl: () => null,
};
