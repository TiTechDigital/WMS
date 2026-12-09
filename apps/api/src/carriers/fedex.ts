import { call, ensureOk, get, str, arr, brief } from "./http.js";
import { mapStatus, money, need, needSender } from "./common.js";
import { CarrierError, type AdapterContext, type Address, type CarrierAdapter, type Parcel, type Rate, type TrackEvent } from "./types.js";

/** FedEx REST APIs (OAuth2 client credentials): Rates, Ship, Cancel, Track. Test mode uses FedEx's sandbox. */
const host = (ctx: AdapterContext) => (ctx.testMode ? "https://apis-sandbox.fedex.com" : "https://apis.fedex.com");
async function token(ctx: AdapterContext): Promise<string> {
  const form = `grant_type=client_credentials&client_id=${encodeURIComponent(ctx.credentials.clientId)}&client_secret=${encodeURIComponent(ctx.credentials.clientSecret)}`;
  const r = await call(ctx.fetch, `${host(ctx)}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
  ensureOk(r, "signing in to FedEx");
  const t = str(get(r.json, "access_token"));
  if (!t) throw new CarrierError("FedEx did not return a login token.");
  return t;
}
const hdr = (t: string) => ({ Authorization: `Bearer ${t}`, "Content-Type": "application/json", "X-locale": "en_US", Accept: "application/json" });
const addr = (a: Address) => ({ streetLines: [a.street1, a.street2].filter(Boolean), city: a.city, stateOrProvinceCode: a.province ?? "", postalCode: a.postalCode, countryCode: a.country });
const person = (a: Address) => ({ personName: a.name, phoneNumber: (a.phone || "0000000000").replace(/[^\d+]/g, ""), companyName: a.company });
const lines = (ps: Parcel[]) => ps.map((p) => ({ weight: { units: "KG", value: Math.max(0.1, p.weightKg) }, dimensions: { length: Math.round(p.lengthCm ?? 20), width: Math.round(p.widthCm ?? 15), height: Math.round(p.heightCm ?? 10), units: "CM" } }));
const today = () => new Date().toISOString().slice(0, 10);

export const fedex: CarrierAdapter = {
  kind: "fedex", label: "FedEx", canVoid: true,
  fields: [
    { key: "clientId", label: "API key", secret: true, required: true, help: "From the FedEx Developer Portal (create a project with Rates, Ship and Track)." },
    { key: "clientSecret", label: "Secret key", secret: true, required: true },
    { key: "accountNumber", label: "FedEx account number", required: true },
  ],
  validate(config, credentials) { need(credentials, ["clientId", "clientSecret"], config, ["accountNumber"]); needSender(config); },
  async test(ctx) { await token(ctx); return { ok: true, message: `Signed in to FedEx (${ctx.testMode ? "sandbox" : "live"}).` }; },
  async rates(ctx, req): Promise<Rate[]> {
    const t = await token(ctx);
    const body = { accountNumber: { value: String(ctx.config.accountNumber) }, requestedShipment: { shipper: { address: addr(req.from) }, recipient: { address: addr(req.to) }, pickupType: "DROPOFF_AT_FEDEX_LOCATION", rateRequestType: ["ACCOUNT"], packagingType: "YOUR_PACKAGING", requestedPackageLineItems: lines(req.parcels) } };
    const r = await call(ctx.fetch, `${host(ctx)}/rate/v1/rates/quotes`, { method: "POST", headers: hdr(t), body: JSON.stringify(body) });
    ensureOk(r, "asking FedEx for prices");
    return arr(get(r.json, "output", "rateReplyDetails")).map((d) => {
      const detail = arr(get(d, "ratedShipmentDetails"))[0];
      return { service: str(get(d, "serviceType")), serviceName: str(get(d, "serviceName")) || str(get(d, "serviceType")), cost: money(get(detail, "totalNetCharge") ?? get(detail, "totalNetFedExCharge")), currency: str(get(detail, "currency")) || "EUR", transitDays: null, estimated: false };
    }).filter((x) => x.service);
  },
  async create(ctx, req) {
    if (!req.service) throw new CarrierError("Pick a FedEx service first.", 422);
    const t = await token(ctx);
    const body = { labelResponseOptions: "LABEL", accountNumber: { value: String(ctx.config.accountNumber) }, requestedShipment: { shipDatestamp: today(), serviceType: req.service, packagingType: "YOUR_PACKAGING", pickupType: "DROPOFF_AT_FEDEX_LOCATION",
      shipper: { contact: person(req.from), address: addr(req.from) }, recipients: [{ contact: person(req.to), address: addr(req.to) }], shippingChargesPayment: { paymentType: "SENDER" },
      labelSpecification: { imageType: ctx.config.labelFormat === "zpl" ? "ZPLII" : "PDF", labelStockType: "STOCK_4X6" }, customerReferences: [{ customerReferenceType: "CUSTOMER_REFERENCE", value: req.reference.slice(0, 40) }], requestedPackageLineItems: lines(req.parcels) } };
    const r = await call(ctx.fetch, `${host(ctx)}/ship/v1/shipments`, { method: "POST", headers: hdr(t), body: JSON.stringify(body) });
    ensureOk(r, "creating the FedEx shipment");
    const ship = arr(get(r.json, "output", "transactionShipments"))[0];
    const master = str(get(ship, "masterTrackingNumber"));
    const pieces = arr(get(ship, "pieceResponses"));
    if (!master || pieces.length < req.parcels.length) throw new CarrierError(`FedEx did not return a tracking number for every parcel: ${brief(r.text)}`);
    return { carrierShipmentId: master, cost: null, currency: "EUR", parcels: req.parcels.map((p, i) => {
      const piece = pieces[i]; const label = str(get(arr(get(piece, "packageDocuments"))[0], "encodedLabel"));
      return { code: p.code, tracking: str(get(piece, "trackingNumber")) || master, carrierParcelId: str(get(piece, "trackingNumber")), label: label ? { format: (ctx.config.labelFormat === "zpl" ? "zpl" : "pdf") as "zpl" | "pdf", data: label } : null };
    }) };
  },
  async void(ctx, s) {
    const t = await token(ctx);
    const r = await call(ctx.fetch, `${host(ctx)}/ship/v1/shipments/cancel`, { method: "PUT", headers: hdr(t), body: JSON.stringify({ accountNumber: { value: String(ctx.config.accountNumber) }, trackingNumber: s.carrierShipmentId }) });
    ensureOk(r, "cancelling the FedEx label");
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const t = await token(ctx);
    const r = await call(ctx.fetch, `${host(ctx)}/track/v1/trackingnumbers`, { method: "POST", headers: hdr(t), body: JSON.stringify({ includeDetailedScans: true, trackingInfo: [{ trackingNumberInfo: { trackingNumber: tracking } }] }) });
    if (r.status === 404) return [];
    ensureOk(r, "reading FedEx tracking");
    return arr(get(r.json, "output", "completeTrackResults", 0, "trackResults", 0, "scanEvents")).map((e) => ({
      status: mapStatus(`${str(get(e, "eventDescription"))} ${str(get(e, "derivedStatus"))}`), description: str(get(e, "eventDescription")),
      location: [str(get(e, "scanLocation", "city")), str(get(e, "scanLocation", "countryCode"))].filter(Boolean).join(", ") || undefined, occurredAt: str(get(e, "date")) || new Date(0).toISOString(),
    })).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: (_c, tracking) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(tracking)}`,
};
