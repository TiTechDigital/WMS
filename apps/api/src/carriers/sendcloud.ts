import { call, ensureOk, download, get, str, arr, basic, brief } from "./http.js";
import { mapStatus, money, need, needSender } from "./common.js";
import { CarrierError, type AdapterContext, type CarrierAdapter, type Rate, type ServicePoint, type ServicePointQuery, type ShipmentRequest, type TrackEvent } from "./types.js";

/**
 * Sendcloud (https://api.sendcloud.dev): one account that reaches DPD, PostNL, bpost, Colissimo, Chronopost, Mondial Relay, Correos, SEUR, Royal Mail,
 * InPost, SDA, BRT, GLS, DHL, UPS and more. The customer switches on their carriers inside Sendcloud; Stokka needs the integration's public and secret key.
 */
const base = "https://panel.sendcloud.sc/api/v2";
const hdr = (ctx: AdapterContext) => ({ Authorization: basic(ctx.credentials.publicKey, ctx.credentials.secretKey), "Content-Type": "application/json", Accept: "application/json" });
const pointsBase = "https://servicepoints.sendcloud.sc/api/v2";
const FILES = /(^|\.)sendcloud\.(sc|dev)$/i;

interface Method { id: number; name: string; carrier: string; min: number; max: number; price: number; days: number | null; point: boolean }
async function methods(ctx: AdapterContext, req: ShipmentRequest): Promise<Method[]> {
  const q = `to_country=${encodeURIComponent(req.to.country)}${ctx.config.senderAddressId ? `&sender_address=${encodeURIComponent(String(ctx.config.senderAddressId))}` : ""}`;
  const r = await call(ctx.fetch, `${base}/shipping_methods?${q}`, { headers: hdr(ctx) });
  ensureOk(r, "asking Sendcloud for shipping methods");
  const kg = Math.max(...req.parcels.map((p) => p.weightKg));
  return arr(get(r.json, "shipping_methods")).flatMap((m) => {
    const country = arr(get(m, "countries")).find((c) => str(get(c, "iso_2")).toUpperCase() === req.to.country.toUpperCase());
    const min = Number(get(m, "min_weight")), max = Number(get(m, "max_weight"));
    if (!country || (Number.isFinite(min) && kg < min) || (Number.isFinite(max) && kg > max)) return [];
    const lead = Number(get(country, "lead_time_hours"));
    return [{ id: Number(get(m, "id")), name: str(get(m, "name")), carrier: str(get(m, "carrier")), min, max, price: money(get(country, "price") ?? get(m, "price")), days: Number.isFinite(lead) && lead > 0 ? Math.ceil(lead / 24) : null, point: str(get(m, "service_point_input")) === "required" }];
  });
}
/** Poste sends "VIA ROMA 12 IT" plus house number "12": drop the country tag and do not repeat the number. */
const tidyStreet = (street: string, houseNo: string) => {
  const st = street.replace(/\s+IT$/i, "").trim(), no = houseNo.replace(/\s+IT$/i, "").trim();
  return no && !st.toUpperCase().endsWith(` ${no.toUpperCase()}`) ? `${st} ${no}` : st;
};
const houseNo = (street: string) => street.match(/^(.*?)[\s,]+(\d+\s?[A-Za-z]?)$/);

export const sendcloud: CarrierAdapter = {
  kind: "sendcloud", label: "Sendcloud", canVoid: true,
  fields: [
    { key: "publicKey", label: "Integration public key", secret: true, required: true, help: "Sendcloud panel → Settings → Integrations → API." },
    { key: "secretKey", label: "Integration secret key", secret: true, required: true },
    { key: "senderAddressId", label: "Sender address ID (optional)", help: "The ID of the sender address saved in Sendcloud." },
  ],
  validate(config, credentials) { need(credentials, ["publicKey", "secretKey"]); needSender(config); },
  async test(ctx) { const r = await call(ctx.fetch, `${base}/user`, { headers: hdr(ctx) }); ensureOk(r, "signing in to Sendcloud"); return { ok: true, message: "Sendcloud accepted the keys." }; },
  async rates(ctx, req): Promise<Rate[]> {
    return (await methods(ctx, req)).map((m) => ({ service: String(m.id), serviceName: `${m.carrier ? m.carrier.toUpperCase() + " " : ""}${m.name}`, cost: money(m.price * req.parcels.length), currency: "EUR", transitDays: m.days, estimated: false, ...(m.point ? { needsServicePoint: true, pointCarrier: m.carrier } : {}) }));
  },
  async servicePoints(ctx, q: ServicePointQuery): Promise<ServicePoint[]> {
    const url = `${pointsBase}/service-points/?country=${encodeURIComponent(q.country.toUpperCase())}&postal_code=${encodeURIComponent(q.postalCode)}&carrier=${encodeURIComponent(q.carrier)}&radius=5000`;
    const r = await call(ctx.fetch, url, { headers: hdr(ctx) });
    if (r.status === 400 && /not activated/i.test(r.text)) throw new CarrierError("Pickup points are switched off for this Sendcloud integration. Turn on \"Enable service point delivery\" in the Sendcloud panel.", 422);
    ensureOk(r, "looking up Sendcloud pickup points");
    return arr(r.json).slice(0, 25).map((p) => {
      const raw = get(p, "distance"), d = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
      return { id: str(get(p, "id")), name: str(get(p, "name")), street: tidyStreet(str(get(p, "street")), str(get(p, "house_number"))), postalCode: str(get(p, "postal_code")), city: str(get(p, "city")), distanceM: Number.isFinite(d) ? Math.round(d) : null };
    }).filter((p) => p.id);
  },
  async create(ctx, req) {
    if (!req.service) throw new CarrierError("Pick a shipping method first.", 422);
    const needs = (await methods(ctx, req).catch(() => [])).find((m) => String(m.id) === req.service)?.point;
    if (needs && !req.servicePoint) throw new CarrierError("This service delivers to a pickup point. Choose one first.", 422);
    const done: { id: string; tracking: string; label: string | null }[] = [];
    try {
      for (const [i, p] of req.parcels.entries()) {
        const hn = houseNo(req.to.street1);
        const parcel = { name: req.to.name, company_name: req.to.company, address: hn ? hn[1] : req.to.street1, house_number: hn ? hn[2] : undefined, address_2: req.to.street2, city: req.to.city, postal_code: req.to.postalCode, country: req.to.country,
          telephone: req.to.phone, email: req.to.email, weight: Math.max(0.01, p.weightKg).toFixed(3), order_number: `${req.reference}-${i + 1}`, shipment: { id: Number(req.service) }, request_label: true,
          sender_address: ctx.config.senderAddressId ? Number(ctx.config.senderAddressId) : undefined, to_service_point: needs ? Number(req.servicePoint) : undefined, length: p.lengthCm, width: p.widthCm, height: p.heightCm };
        const r = await call(ctx.fetch, `${base}/parcels`, { method: "POST", headers: hdr(ctx), body: JSON.stringify({ parcel }) });
        ensureOk(r, "creating the Sendcloud parcel");
        const pr = get(r.json, "parcel");
        const id = str(get(pr, "id")), tracking = str(get(pr, "tracking_number"));
        if (!id || !tracking) throw new CarrierError(`Sendcloud did not return a tracking number: ${brief(r.text)}`);
        done.push({ id, tracking, label: null });
        const url = str(get(pr, "label", "label_printer")) || str(get(pr, "label", "normal_printer", 0));
        if (url) done[done.length - 1].label = await download(ctx.fetch, url, FILES, hdr(ctx));
      }
    } catch (e) {
      await Promise.all(done.map((d) => call(ctx.fetch, `${base}/parcels/${encodeURIComponent(d.id)}/cancel`, { method: "POST", headers: hdr(ctx) }).catch(() => undefined)));
      throw e;
    }
    return { carrierShipmentId: done.map((d) => d.id).join(","), cost: null, currency: "EUR", parcels: req.parcels.map((p, i) => ({ code: p.code, tracking: done[i].tracking, carrierParcelId: done[i].id, label: done[i].label ? { format: "pdf" as const, data: done[i].label! } : null })) };
  },
  async void(ctx, s) {
    for (const id of s.carrierShipmentId.split(",")) {
      const r = await call(ctx.fetch, `${base}/parcels/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: hdr(ctx) });
      ensureOk(r, "cancelling the Sendcloud label");
    }
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const r = await call(ctx.fetch, `${base}/tracking/${encodeURIComponent(tracking)}`, { headers: hdr(ctx) });
    if (r.status === 404) return [];
    ensureOk(r, "reading Sendcloud tracking");
    return arr(get(r.json, "statuses")).map((e) => ({ status: mapStatus(`${str(get(e, "carrier_message"))} ${str(get(e, "parcel_status"))}`), description: str(get(e, "carrier_message")) || str(get(e, "parcel_status")), occurredAt: str(get(e, "carrier_update_timestamp")) || new Date(0).toISOString() }))
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: () => null,
};
