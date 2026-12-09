import { call, ensureOk, download, get, str, arr, basic, brief } from "./http.js";
import { mapStatus, money, need, needSender } from "./common.js";
import { CarrierError, type AdapterContext, type Address, type CarrierAdapter, type Parcel, type Rate, type ShipmentRequest, type TrackEvent } from "./types.js";

/**
 * EasyPost (https://docs.easypost.com): one account that reaches USPS, Canada Post, Royal Mail, DPD UK, Australia Post, UPS, FedEx, DHL and many more.
 * The customer connects their carriers inside EasyPost; Stokka only needs the EasyPost API key (a test key "EZTK..." gives test labels).
 */
const base = "https://api.easypost.com/v2";
const FILES = /(^|\.)(easypost\.com|easypost-files\.s3[.-][a-z0-9-]*\.amazonaws\.com|s3[.-][a-z0-9-]*\.amazonaws\.com)$/i;
const hdr = (ctx: AdapterContext) => ({ Authorization: basic(ctx.credentials.apiKey, ""), "Content-Type": "application/json", Accept: "application/json" });
const addr = (a: Address) => ({ name: a.name, company: a.company, street1: a.street1, street2: a.street2, city: a.city, state: a.province, zip: a.postalCode, country: a.country, phone: a.phone, email: a.email });
const oz = (kg: number) => Math.max(0.1, Math.round(kg * 35.274 * 10) / 10);
const parcel = (p: Parcel) => ({ weight: oz(p.weightKg), length: p.lengthCm ? p.lengthCm / 2.54 : undefined, width: p.widthCm ? p.widthCm / 2.54 : undefined, height: p.heightCm ? p.heightCm / 2.54 : undefined });
/** The label's real type, read from its first bytes (EasyPost sends a PNG when no PDF exists for the carrier). */
const kindOf = (b64: string, zpl: boolean): "pdf" | "png" | "zpl" | "gif" => {
  const h = Buffer.from(b64.slice(0, 16), "base64");
  if (h.subarray(0, 4).toString() === "%PDF") return "pdf";
  if (h[0] === 0x89 && h.subarray(1, 4).toString() === "PNG") return "png";
  if (h.subarray(0, 3).toString() === "GIF") return "gif";
  return zpl ? "zpl" : "pdf";
};
const key = (carrier: string, service: string) => `${carrier}|${service}`;

async function newShipment(ctx: AdapterContext, req: ShipmentRequest, p: Parcel) {
  const r = await call(ctx.fetch, `${base}/shipments`, { method: "POST", headers: hdr(ctx), body: JSON.stringify({ shipment: { to_address: addr(req.to), from_address: addr(req.from), parcel: parcel(p), reference: req.reference.slice(0, 40), options: { label_format: ctx.config.labelFormat === "zpl" ? "ZPL" : "PDF" } } }) });
  ensureOk(r, "asking EasyPost for prices");
  return r.json;
}
const ratesOf = (shipment: unknown) => arr(get(shipment, "rates")).map((x) => ({ id: str(get(x, "id")), carrier: str(get(x, "carrier")), service: str(get(x, "service")), cost: money(get(x, "rate")), currency: str(get(x, "currency")) || "USD", days: Number(get(x, "delivery_days")) }));

export const easypost: CarrierAdapter = {
  kind: "easypost", label: "EasyPost", canVoid: true,
  fields: [{ key: "apiKey", label: "EasyPost API key", secret: true, required: true, help: "EZAK... for live labels, EZTK... for test labels. Add your carrier accounts inside EasyPost first." }],
  validate(config, credentials) { need(credentials, ["apiKey"]); needSender(config); },
  async test(ctx) {
    const r = await call(ctx.fetch, `${base}/shipments?page_size=1`, { headers: hdr(ctx) });
    ensureOk(r, "signing in to EasyPost");
    return { ok: true, message: `EasyPost accepted the key (${ctx.credentials.apiKey.startsWith("EZTK") ? "test" : "live"} mode).` };
  },
  async rates(ctx, req): Promise<Rate[]> {
    const shipments = await Promise.all(req.parcels.map((p) => newShipment(ctx, req, p)));
    const per = shipments.map((s) => new Map(ratesOf(s).map((x) => [key(x.carrier, x.service), x])));
    return [...per[0].keys()].filter((k) => per.every((m) => m.has(k))).map((k) => {
      const parts = per.map((m) => m.get(k)!);
      return { service: k, serviceName: `${parts[0].carrier} ${parts[0].service}`, cost: money(parts.reduce((s, x) => s + x.cost, 0)), currency: parts[0].currency, transitDays: Math.max(...parts.map((x) => x.days || 0)) || null, estimated: false };
    });
  },
  async create(ctx, req) {
    if (!req.service) throw new CarrierError("Pick a service first.", 422);
    const bought: { shipmentId: string; tracking: string; label: string | null; cost: number; currency: string }[] = [];
    try {
      for (const p of req.parcels) {
        const sh = await newShipment(ctx, req, p);
        const rate = ratesOf(sh).find((x) => key(x.carrier, x.service) === req.service);
        if (!rate) throw new CarrierError("That service is no longer offered for this parcel. Get the prices again.", 422);
        const r = await call(ctx.fetch, `${base}/shipments/${encodeURIComponent(str(get(sh, "id")))}/buy`, { method: "POST", headers: hdr(ctx), body: JSON.stringify({ rate: { id: rate.id } }) });
        ensureOk(r, "buying the label from EasyPost");
        const tracking = str(get(r.json, "tracking_code"));
        const url = ctx.config.labelFormat === "zpl" ? str(get(r.json, "postage_label", "label_zpl_url")) : str(get(r.json, "postage_label", "label_pdf_url")) || str(get(r.json, "postage_label", "label_url"));
        if (!tracking) throw new CarrierError(`EasyPost did not return a tracking number: ${brief(r.text)}`);
        const rec = { shipmentId: str(get(sh, "id")), tracking, label: null as string | null, cost: rate.cost, currency: rate.currency };
        bought.push(rec);
        if (url) rec.label = await download(ctx.fetch, url, FILES);
      }
    } catch (e) {
      // Do not leave labels paid for when a later carton failed.
      await Promise.all(bought.map((b) => call(ctx.fetch, `${base}/shipments/${encodeURIComponent(b.shipmentId)}/refund`, { method: "POST", headers: hdr(ctx) }).catch(() => undefined)));
      throw e;
    }
    return { carrierShipmentId: bought.map((b) => b.shipmentId).join(","), cost: money(bought.reduce((s, b) => s + b.cost, 0)), currency: bought[0].currency,
      parcels: req.parcels.map((p, i) => ({ code: p.code, tracking: bought[i].tracking, carrierParcelId: bought[i].shipmentId, label: bought[i].label ? { format: kindOf(bought[i].label!, ctx.config.labelFormat === "zpl"), data: bought[i].label! } : null })) };
  },
  async void(ctx, s) {
    for (const id of s.carrierShipmentId.split(",")) {
      const r = await call(ctx.fetch, `${base}/shipments/${encodeURIComponent(id)}/refund`, { method: "POST", headers: hdr(ctx) });
      ensureOk(r, "asking EasyPost to refund the label");
    }
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const r = await call(ctx.fetch, `${base}/trackers`, { method: "POST", headers: hdr(ctx), body: JSON.stringify({ tracker: { tracking_code: tracking } }) });
    if (r.status === 404) return [];
    ensureOk(r, "reading EasyPost tracking");
    return arr(get(r.json, "tracking_details")).map((e) => ({ status: mapStatus(`${str(get(e, "message"))} ${str(get(e, "status"))}`), description: str(get(e, "message")) || str(get(e, "status")),
      location: [str(get(e, "tracking_location", "city")), str(get(e, "tracking_location", "country"))].filter(Boolean).join(", ") || undefined, occurredAt: str(get(e, "datetime")) || new Date(0).toISOString() })).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: () => null,
};
