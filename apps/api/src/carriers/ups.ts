import { call, ensureOk, get, str, arr, basic, brief } from "./http.js";
import { mapStatus, money, need, needSender } from "./common.js";
import { CarrierError, type AdapterContext, type Address, type CarrierAdapter, type Parcel, type Rate, type TrackEvent } from "./types.js";

/** UPS REST APIs (OAuth2 client credentials): Rating, Shipping, Void, Tracking. Test mode uses UPS's customer integration environment (CIE). */
const host = (ctx: AdapterContext) => (ctx.testMode ? "https://wwwcie.ups.com" : "https://onlinetools.ups.com");
const V = "v2409";
export const UPS_SERVICES: Record<string, string> = { "01": "UPS Next Day Air", "02": "UPS 2nd Day Air", "03": "UPS Ground", "07": "UPS Express", "08": "UPS Expedited", "11": "UPS Standard", "12": "UPS 3 Day Select", "14": "UPS Next Day Air Early", "54": "UPS Express Plus", "59": "UPS 2nd Day Air A.M.", "65": "UPS Saver" };

async function token(ctx: AdapterContext): Promise<string> {
  const r = await call(ctx.fetch, `${host(ctx)}/security/v1/oauth/token`, { method: "POST", headers: { Authorization: basic(ctx.credentials.clientId, ctx.credentials.clientSecret), "Content-Type": "application/x-www-form-urlencoded", "x-merchant-id": String(ctx.config.accountNumber) }, body: "grant_type=client_credentials" });
  ensureOk(r, "signing in to UPS");
  const t = str(get(r.json, "access_token"));
  if (!t) throw new CarrierError("UPS did not return a login token.");
  return t;
}
const hdr = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json", Accept: "application/json", transId: Math.random().toString(36).slice(2, 12), transactionSrc: "stokka" });
const address = (a: Address) => ({ AddressLine: [a.street1, a.street2].filter(Boolean), City: a.city, StateProvinceCode: a.province ?? "", PostalCode: a.postalCode, CountryCode: a.country });
const party = (a: Address, extra: object = {}) => ({ Name: (a.company || a.name).slice(0, 35), AttentionName: a.name.slice(0, 35), Phone: { Number: a.phone || "0000000000" }, Address: address(a), ...extra });
const pack = (p: Parcel) => ({ PackagingType: { Code: "02" }, Dimensions: { UnitOfMeasurement: { Code: "CM" }, Length: String(Math.round(p.lengthCm ?? 20)), Width: String(Math.round(p.widthCm ?? 15)), Height: String(Math.round(p.heightCm ?? 10)) }, PackageWeight: { UnitOfMeasurement: { Code: "KGS" }, Weight: Math.max(0.1, p.weightKg).toFixed(1) } });

export const ups: CarrierAdapter = {
  kind: "ups", label: "UPS", canVoid: true,
  fields: [
    { key: "clientId", label: "Client ID", secret: true, required: true, help: "From the UPS developer portal (create an app, add Rating, Shipping, Tracking)." },
    { key: "clientSecret", label: "Client secret", secret: true, required: true },
    { key: "accountNumber", label: "UPS account (shipper) number", required: true },
  ],
  validate(config, credentials) { need(credentials, ["clientId", "clientSecret"], config, ["accountNumber"]); needSender(config); },
  async test(ctx) { await token(ctx); return { ok: true, message: `Signed in to UPS (${ctx.testMode ? "test" : "live"}).` }; },
  async rates(ctx, req): Promise<Rate[]> {
    const t = await token(ctx);
    const shipper = party(req.from, { ShipperNumber: String(ctx.config.accountNumber) });
    const body = { RateRequest: { Request: { RequestOption: "Shop" }, Shipment: { Shipper: shipper, ShipTo: party(req.to), ShipFrom: party(req.from), Package: req.parcels.map(pack),
      ShipmentRatingOptions: { NegotiatedRatesIndicator: "Y" } } } };
    const r = await call(ctx.fetch, `${host(ctx)}/api/rating/${V}/Shop`, { method: "POST", headers: hdr(t), body: JSON.stringify(body) });
    ensureOk(r, "asking UPS for prices");
    return arr(get(r.json, "RateResponse", "RatedShipment")).map((x) => {
      const code = str(get(x, "Service", "Code"));
      const total = get(x, "NegotiatedRateCharges", "TotalCharge") ?? get(x, "TotalCharges");
      const days = Number(get(x, "GuaranteedDelivery", "BusinessDaysInTransit"));
      return { service: code, serviceName: UPS_SERVICES[code] ?? `UPS service ${code}`, cost: money(get(total, "MonetaryValue")), currency: str(get(total, "CurrencyCode")) || "EUR", transitDays: Number.isFinite(days) && days > 0 ? days : null, estimated: false };
    }).filter((x) => x.service);
  },
  async create(ctx, req) {
    if (!req.service) throw new CarrierError("Pick a UPS service first.", 422);
    const t = await token(ctx);
    const body = { ShipmentRequest: { Request: { RequestOption: "nonvalidate" }, Shipment: { Description: (req.contents || "Goods").slice(0, 50), Shipper: party(req.from, { ShipperNumber: String(ctx.config.accountNumber) }), ShipTo: party(req.to), ShipFrom: party(req.from),
      PaymentInformation: { ShipmentCharge: { Type: "01", BillShipper: { AccountNumber: String(ctx.config.accountNumber) } } }, Service: { Code: req.service, Description: UPS_SERVICES[req.service] ?? "" },
      ReferenceNumber: { Value: req.reference.slice(0, 35) }, Package: req.parcels.map((p) => ({ Description: "Parcel", Packaging: { Code: "02" }, Dimensions: pack(p).Dimensions, PackageWeight: pack(p).PackageWeight })) },
      LabelSpecification: ctx.config.labelFormat === "zpl" ? { LabelImageFormat: { Code: "ZPL" }, LabelStockSize: { Height: "6", Width: "4" } } : { LabelImageFormat: { Code: "GIF" }, HTTPUserAgent: "Mozilla/4.5" } } };
    const r = await call(ctx.fetch, `${host(ctx)}/api/shipments/${V}/ship`, { method: "POST", headers: hdr(t), body: JSON.stringify(body) });
    ensureOk(r, "creating the UPS shipment");
    const res = get(r.json, "ShipmentResponse", "ShipmentResults");
    const id = str(get(res, "ShipmentIdentificationNumber"));
    const results = arr(get(res, "PackageResults"));
    if (!id || results.length < req.parcels.length) throw new CarrierError(`UPS did not return a tracking number for every parcel: ${brief(r.text)}`);
    return { carrierShipmentId: id, cost: money(get(res, "ShipmentCharges", "TotalCharges", "MonetaryValue")) || null, currency: str(get(res, "ShipmentCharges", "TotalCharges", "CurrencyCode")) || "EUR",
      parcels: req.parcels.map((p, i) => { const pr = results[i]; const data = str(get(pr, "ShippingLabel", "GraphicImage")); const fmt = str(get(pr, "ShippingLabel", "ImageFormat", "Code")).toLowerCase();
        return { code: p.code, tracking: str(get(pr, "TrackingNumber")), carrierParcelId: str(get(pr, "TrackingNumber")), label: data ? { format: (fmt === "zpl" ? "zpl" : "gif") as "zpl" | "gif", data } : null }; }) };
  },
  async void(ctx, s) {
    const t = await token(ctx);
    const r = await call(ctx.fetch, `${host(ctx)}/api/shipments/${V}/void/cancel/${encodeURIComponent(s.carrierShipmentId)}`, { method: "DELETE", headers: hdr(t) });
    ensureOk(r, "cancelling the UPS label");
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const t = await token(ctx);
    const r = await call(ctx.fetch, `${host(ctx)}/api/track/v1/details/${encodeURIComponent(tracking)}?locale=en_US`, { headers: hdr(t) });
    if (r.status === 404) return [];
    ensureOk(r, "reading UPS tracking");
    return arr(get(r.json, "trackResponse", "shipment", 0, "package", 0, "activity")).map((a) => {
      const d = str(get(a, "date")), h = str(get(a, "time")).padStart(6, "0");
      const city = str(get(a, "location", "address", "city")), cc = str(get(a, "location", "address", "countryCode"));
      const desc = str(get(a, "status", "description"));
      return { status: mapStatus(`${desc} ${str(get(a, "status", "type")) === "D" ? "delivered" : ""}`), description: desc, location: [city, cc].filter(Boolean).join(", ") || undefined,
        occurredAt: d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${h.slice(0, 2)}:${h.slice(2, 4)}:${h.slice(4, 6)}Z` : new Date(0).toISOString() };
    }).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: (_c, tracking) => `https://www.ups.com/track?tracknum=${encodeURIComponent(tracking)}`,
};
