import { randomInt } from "node:crypto";
import { call, ensureOk, get, str, arr, brief } from "./http.js";
import { mapStatus, need, needSender, tableRates } from "./common.js";
import { CarrierError, type AdapterContext, type CarrierAdapter, type CreatedParcel, type TrackEvent } from "./types.js";

/** BRT (Bartolini) REST web services ("ShipmentCreate"/"Delete"/tracking). The sandbox is the same host with the sandbox user BRT issues. */
const base = "https://api.brt.it/rest/v1";
const account = (ctx: AdapterContext) => ({ userID: ctx.credentials.userId, password: ctx.credentials.password });
const sec = (r: unknown, key: string) => get(r, key, "executionMessage");
function checkExec(msg: unknown, what: string) {
  const code = Number(get(msg, "code"));
  const sev = str(get(msg, "severity")).toUpperCase();
  if ((Number.isFinite(code) && code < 0) || sev === "ERROR") throw new CarrierError(`BRT refused ${what}: ${str(get(msg, "codeDesc")) || str(get(msg, "message")) || "no reason given"}`, 422);
}

export const brt: CarrierAdapter = {
  kind: "brt", label: "BRT (Bartolini)", canVoid: true,
  fields: [
    { key: "userId", label: "BRT user ID", secret: true, required: true },
    { key: "password", label: "BRT password", secret: true, required: true },
    { key: "customerCode", label: "Sender customer code", required: true, help: "Your BRT customer code (codice cliente mittente)." },
    { key: "departureDepot", label: "Departure depot (filiale)", required: true, help: "The BRT branch number you ship from." },
  ],
  validate(config, credentials) { need(credentials, ["userId", "password"], config, ["customerCode", "departureDepot"]); needSender(config); },
  async test(ctx) {
    // Reading the tracking of a made-up parcel proves the login without creating anything.
    const r = await call(ctx.fetch, `${base}/tracking/parcelID/000000000000`, { headers: { userID: ctx.credentials.userId, password: ctx.credentials.password, Accept: "application/json" } });
    if (r.status === 401 || r.status === 403) throw new CarrierError("BRT refused the user ID or password.");
    return { ok: true, message: "BRT accepted the login." };
  },
  async rates(ctx, req) { return tableRates(ctx.config, req, { code: "STD", name: "BRT standard parcel" }); },
  async create(ctx, req) {
    const numericRef = randomInt(100_000_000, 999_999_999);
    const kg = req.parcels.reduce((s, p) => s + p.weightKg, 0);
    const body = { account: account(ctx), createData: {
      network: "", departureDepot: Number(ctx.config.departureDepot), senderCustomerCode: Number(ctx.config.customerCode), deliveryFreightTypeCode: "DAP",
      consigneeCompanyName: req.to.company || req.to.name, consigneeAddress: [req.to.street1, req.to.street2].filter(Boolean).join(" "), consigneeZIPCode: req.to.postalCode, consigneeCity: req.to.city,
      consigneeProvinceAbbreviation: req.to.province ?? "", consigneeCountryAbbreviationISOAlpha2: req.to.country, consigneeContactName: req.to.name, consigneeTelephone: req.to.phone ?? "", consigneeEMail: req.to.email ?? "",
      numberOfParcels: req.parcels.length, weightKG: Math.max(0.1, Math.round(kg * 10) / 10), numericSenderReference: numericRef, alphanumericSenderReference: req.reference.slice(0, 15),
      cashOnDelivery: req.codAmount ? String(req.codAmount) : undefined, isCODMandatory: req.codAmount ? "1" : "0",
    }, isLabelRequired: 1, labelParameters: { outputType: "PDF", isBorderRequired: "0", isLogoRequired: "0", isBarcodeControlRowRequired: "0" } };
    const r = await call(ctx.fetch, `${base}/shipments/shipment`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    ensureOk(r, "creating the BRT shipment");
    checkExec(sec(r.json, "createResponse"), "the shipment");
    const labels = arr(get(r.json, "createResponse", "labels", "label"));
    const parcels: CreatedParcel[] = req.parcels.map((p, i) => {
      const l = labels[i];
      const tracking = str(get(l, "parcelNumberGeoPost")) || str(get(l, "parcelID")) || "";
      return { code: p.code, tracking, carrierParcelId: tracking, label: str(get(l, "stream")) ? { format: "pdf" as const, data: str(get(l, "stream")) } : null };
    });
    if (parcels.some((p) => !p.tracking)) throw new CarrierError(`BRT did not return a tracking number for every parcel: ${brief(r.text)}`);
    return { carrierShipmentId: String(numericRef), parcels, cost: null, currency: "EUR" };
  },
  async void(ctx, s) {
    const r = await call(ctx.fetch, `${base}/shipments/delete`, { method: "PUT", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ account: account(ctx), deleteData: { senderCustomerCode: Number(ctx.config.customerCode), numericSenderReference: Number(s.carrierShipmentId) } }) });
    ensureOk(r, "cancelling the BRT label");
    checkExec(sec(r.json, "deleteResponse"), "the cancellation");
  },
  async track(ctx, tracking): Promise<TrackEvent[]> {
    const r = await call(ctx.fetch, `${base}/tracking/parcelID/${encodeURIComponent(tracking)}`, { headers: { userID: ctx.credentials.userId, password: ctx.credentials.password, Accept: "application/json" } });
    if (r.status === 404) return [];
    ensureOk(r, "reading BRT tracking");
    return arr(get(r.json, "bolla", "lista_eventi") ?? get(r.json, "bolla", "eventi")).map((x) => {
      const e = get(x, "evento") ?? x;
      const d = str(get(e, "data")), h = str(get(e, "ora"));
      const iso = /^\d{2}\.\d{2}\.\d{2,4}$|^\d{2}\/\d{2}\/\d{2,4}$/.test(d) ? `${d.slice(6).length === 2 ? "20" + d.slice(6) : d.slice(6)}-${d.slice(3, 5)}-${d.slice(0, 2)}T${h.replace(".", ":") || "00:00"}:00Z` : new Date(0).toISOString();
      return { status: mapStatus(str(get(e, "descrizione"))), description: str(get(e, "descrizione")), location: str(get(e, "filiale", "descrizione")) || undefined, occurredAt: iso };
    }).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  },
  trackingUrl: (_c, tracking) => `https://www.mybrt.it/it/mybrt/my-parcels/incoming?parcelNumber=${encodeURIComponent(tracking)}`,
};
