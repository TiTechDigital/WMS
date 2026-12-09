import { call, ensureOk, get, str, arr, basic, brief } from "./http.js";
import { mapStatus, money, need, needSender } from "./common.js";
import { CarrierError, type AdapterContext, type Address, type CarrierAdapter, type Parcel, type Rate, type TrackEvent } from "./types.js";

/** DHL Express "MyDHL API" (REST, basic auth with the API key and secret). Test mode uses DHL's /test path. */
const base = (ctx: AdapterContext) => `https://express.api.dhl.com/mydhlapi${ctx.testMode ? "/test" : ""}`;
const auth = (ctx: AdapterContext) => ({ Authorization: basic(ctx.credentials.apiKey, ctx.credentials.apiSecret), "Content-Type": "application/json", Accept: "application/json" });
const when = (d = new Date(Date.now() + 86_400_000)) => `${d.toISOString().slice(0, 10)}T10:00:00GMT+00:00`;
const pkgs = (ps: Parcel[]) => ps.map((p) => ({ weight: Math.max(0.1, p.weightKg), dimensions: { length: p.lengthCm ?? 20, width: p.widthCm ?? 15, height: p.heightCm ?? 10 } }));
const place = (a: Address) => ({ postalCode: a.postalCode, cityName: a.city, countryCode: a.country, provinceCode: a.province, addressLine1: a.street1, addressLine2: a.street2 });
const contact = (a: Address) => ({ phone: a.phone || "0000000000", companyName: a.company || a.name, fullName: a.name, email: a.email });
const eu = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" "));
const customs = (from: Address, to: Address) => from.country !== to.country && !(eu.has(from.country) && eu.has(to.country));

export const dhl: CarrierAdapter = {
  kind: "dhl", label: "DHL Express", canVoid: false,
  fields: [
    { key: "apiKey", label: "API key", secret: true, required: true, help: "From the DHL Express developer portal (MyDHL API)." },
    { key: "apiSecret", label: "API secret", secret: true, required: true },
    { key: "accountNumber", label: "DHL account number", required: true },
  ],
  validate(config, credentials) { need(credentials, ["apiKey", "apiSecret"], config, ["accountNumber"]); needSender(config); },
  async test(ctx) {
    const r = await call(ctx.fetch, `${base(ctx)}/address-validate?type=delivery&countryCode=IT&postalCode=00100&cityName=Roma`, { headers: auth(ctx) });
    ensureOk(r, "signing in to DHL");
    return { ok: true, message: `DHL accepted the login (${ctx.testMode ? "test" : "live"}).` };
  },
  async rates(ctx, req): Promise<Rate[]> {
    const body = { customerDetails: { shipperDetails: place(req.from), receiverDetails: place(req.to) }, accounts: [{ typeCode: "shipper", number: String(ctx.config.accountNumber) }], plannedShippingDateAndTime: when(), unitOfMeasurement: "metric", isCustomsDeclarable: customs(req.from, req.to), packages: pkgs(req.parcels) };
    const r = await call(ctx.fetch, `${base(ctx)}/rates`, { method: "POST", headers: auth(ctx), body: JSON.stringify(body) });
    ensureOk(r, "asking DHL for prices");
    return arr(get(r.json, "products")).map((p) => {
      const prices = arr(get(p, "totalPrice"));
      const billing = prices.find((x) => str(get(x, "currencyType")) === "BILLC") ?? prices[0];
      return { service: str(get(p, "productCode")), serviceName: str(get(p, "productName")) || str(get(p, "productCode")), cost: money(get(billing, "price")), currency: str(get(billing, "priceCurrency")) || "EUR",
        transitDays: Number.isFinite(Number(get(p, "deliveryCapabilities", "totalTransitDays"))) ? Number(get(p, "deliveryCapabilities", "totalTransitDays")) : null, estimated: false };
    }).filter((x) => x.service);
  },
  async create(ctx, req) {
    if (!req.service) throw new CarrierError("Pick a DHL service first.", 422);
    const body = { plannedShippingDateAndTime: when(), pickup: { isRequested: false }, productCode: req.service, accounts: [{ typeCode: "shipper", number: String(ctx.config.accountNumber) }],
      customerDetails: { shipperDetails: { postalAddress: place(req.from), contactInformation: contact(req.from) }, receiverDetails: { postalAddress: place(req.to), contactInformation: contact(req.to) } },
      content: { packages: pkgs(req.parcels).map((p, i) => ({ ...p, customerReferences: [{ value: `${req.reference}-${i + 1}` }] })), isCustomsDeclarable: customs(req.from, req.to), description: req.contents || "Goods", incoterm: "DAP", unitOfMeasurement: "metric" },
      customerReferences: [{ typeCode: "CU", value: req.reference }], outputImageProperties: { encodingFormat: ctx.config.labelFormat === "zpl" ? "zpl" : "pdf", imageOptions: [{ typeCode: "label" }] } };
    const r = await call(ctx.fetch, `${base(ctx)}/shipments`, { method: "POST", headers: auth(ctx), body: JSON.stringify(body) });
    ensureOk(r, "creating the DHL shipment");
    const master = str(get(r.json, "shipmentTrackingNumber"));
    const packs = arr(get(r.json, "packages"));
    const doc = arr(get(r.json, "documents")).find((d) => str(get(d, "typeCode")) === "label") ?? arr(get(r.json, "documents"))[0];
    if (!master || packs.length < req.parcels.length) throw new CarrierError(`DHL did not return a tracking number for every parcel: ${brief(r.text)}`);
    const price = arr(get(r.json, "shipmentCharges"))[0];
    // DHL returns ONE document that holds the labels of all parcels, so it is stored on the first parcel only.
    return { carrierShipmentId: master, cost: price ? money(get(price, "price")) : null, currency: str(get(price, "currencyType")) || "EUR",
      parcels: req.parcels.map((p, i) => ({ code: p.code, tracking: str(get(packs[i], "trackingNumber")) || master, carrierParcelId: str(get(packs[i], "trackingNumber")), label: i === 0 && doc ? { format: ctx.config.labelFormat === "zpl" ? "zpl" : "pdf", data: str(get(doc, "content")) } : null })) };
  },
  async void() { throw new Error("DHL Express has no way to cancel a label through the API."); },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const r = await call(ctx.fetch, `${base(ctx)}/tracking?shipmentTrackingNumber=${encodeURIComponent(tracking)}&trackingView=all-checkpoints`, { headers: auth(ctx) });
    if (r.status === 404) return [];
    ensureOk(r, "reading DHL tracking");
    return arr(get(r.json, "shipments", 0, "events")).map((e) => ({ status: mapStatus(str(get(e, "description"))), description: str(get(e, "description")), location: str(get(e, "serviceArea", 0, "description")) || undefined,
      occurredAt: `${str(get(e, "date"))}T${str(get(e, "time")) || "00:00:00"}Z` })).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: (_c, tracking) => `https://www.dhl.com/it-it/home/tracking.html?tracking-id=${encodeURIComponent(tracking)}`,
};
