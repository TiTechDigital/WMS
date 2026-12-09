import { call, ensureOk, get, str, arr, basic, brief } from "./http.js";
import { isoDate, mapStatus, need, needSender, tableRates } from "./common.js";
import { CarrierError, type AdapterContext, type Address, type CarrierAdapter, type CreatedParcel, type ShipmentRequest, type TrackEvent } from "./types.js";

/** GLS Group "ShipIT" REST API (OAuth2 client credentials). https://dev-portal.gls-group.net */
const base = (ctx: AdapterContext) => (ctx.testMode ? "https://api-sandbox.gls-group.net" : "https://api.gls-group.net");
const JSONV = "application/glsVersion1+json, application/json";

async function token(ctx: AdapterContext): Promise<string> {
  const r = await call(ctx.fetch, `${base(ctx)}/oauth2/v2/token`, { method: "POST", headers: { Authorization: basic(ctx.credentials.clientId, ctx.credentials.clientSecret), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: "grant_type=client_credentials" });
  ensureOk(r, "signing in to GLS");
  const t = str(get(r.json, "access_token"));
  if (!t) throw new CarrierError("GLS did not return a login token.");
  return t;
}
const addr = (a: Address) => ({ Name1: a.company || a.name, Name2: a.company ? a.name : undefined, CountryCode: a.country, ZIPCode: a.postalCode, City: a.city, Street: [a.street1, a.street2].filter(Boolean).join(" "), eMail: a.email, MobilePhoneNumber: a.phone });
const hdr = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/glsVersion1+json", Accept: JSONV });

export const gls: CarrierAdapter = {
  kind: "gls", label: "GLS", canVoid: true,
  fields: [
    { key: "clientId", label: "Client ID", secret: true, required: true, help: "From the GLS developer portal (ShipIT API)." },
    { key: "clientSecret", label: "Client secret", secret: true, required: true },
    { key: "contactId", label: "Contact ID", required: true, help: "Your GLS contact (shipper) ID." },
  ],
  validate(config, credentials) { need(credentials, ["clientId", "clientSecret"], config, ["contactId"]); needSender(config); },
  async test(ctx) { await token(ctx); return { ok: true, message: `Signed in to GLS (${ctx.testMode ? "sandbox" : "live"}).` }; },
  async rates(ctx, req) { return tableRates(ctx.config, req, { code: "PARCEL", name: "GLS Business Parcel" }); },
  async create(ctx, req: ShipmentRequest) {
    const t = await token(ctx);
    const parcels: CreatedParcel[] = [];
    let first = "";
    // ShipIT creates one parcel per shipment unit. We send one request per parcel so each carton gets its own tracking number and label.
    for (const [i, p] of req.parcels.entries()) {
      const body = { Shipment: { ShipmentReference: [req.reference], ShippingDate: isoDate(), Product: "PARCEL", Consignee: { Address: addr(req.to) }, Shipper: { ContactID: String(ctx.config.contactId) },
        ShipmentUnit: [{ Weight: Math.max(0.1, p.weightKg), ShipmentUnitReference: [`${req.reference}-${i + 1}`] }] }, PrintingOptions: { ReturnLabels: { TemplateSet: "NONE", LabelFormat: ctx.config.labelFormat === "zpl" ? "ZEBRA" : "PDF" } } };
      const r = await call(ctx.fetch, `${base(ctx)}/shipit-farm/v1/backend/rs/shipments`, { method: "POST", headers: hdr(t), body: JSON.stringify(body) });
      ensureOk(r, "creating the GLS shipment");
      const unit = arr(get(r.json, "CreatedShipment", "ParcelData"))[0];
      const track = str(get(unit, "TrackID")) || str(get(unit, "ParcelNumber"));
      const data = str(get(arr(get(r.json, "CreatedShipment", "PrintData"))[0], "Data"));
      if (!track) throw new CarrierError(`GLS did not return a tracking number: ${brief(r.text)}`);
      if (!first) first = track;
      parcels.push({ code: p.code, tracking: track, carrierParcelId: track, label: data ? { format: ctx.config.labelFormat === "zpl" ? "zpl" : "pdf", data } : null });
    }
    return { carrierShipmentId: first, parcels, cost: null, currency: "EUR" };
  },
  async void(ctx, s) {
    const t = await token(ctx);
    for (const track of s.trackings) {
      const r = await call(ctx.fetch, `${base(ctx)}/shipit-farm/v1/backend/rs/shipments/cancel/${encodeURIComponent(track)}`, { method: "POST", headers: hdr(t) });
      ensureOk(r, "cancelling the GLS label");
    }
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const t = await token(ctx);
    const r = await call(ctx.fetch, `${base(ctx)}/tracking/simple/v1/parcels/${encodeURIComponent(tracking)}`, { headers: { Authorization: `Bearer ${t}`, Accept: "application/json" } });
    if (r.status === 404) return [];
    ensureOk(r, "reading GLS tracking");
    return arr(get(r.json, "parcels", 0, "events") ?? get(r.json, "events")).map((e) => ({
      status: mapStatus(str(get(e, "description"))), description: str(get(e, "description")), location: str(get(e, "location")) || undefined, occurredAt: str(get(e, "timestamp")) || new Date(0).toISOString(),
    })).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: (_c, tracking) => `https://gls-group.com/IT/it/ricerca-spedizioni?match=${encodeURIComponent(tracking)}`,
};
