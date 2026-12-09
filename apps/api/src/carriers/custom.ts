import { randomInt } from "node:crypto";
import { renderLabel } from "./label.js";
import { CarrierError, type Address, type CarrierAdapter, type CreatedShipment, type Rate, type ShipmentRequest } from "./types.js";

/**
 * "Custom carrier": any carrier or courier that has no API here (a local courier, the company's own vans, pallet networks...). The customer
 * enters its services and price table once; Stokka quotes from that table, makes its own label and tracking numbers, and links to the
 * carrier's public tracking page through a URL template such as https://courier.example/track?no={tracking}.
 */
export interface CustomService { code: string; name: string; transitDays: number; baseFee: number; perKg: number; maxWeightKg?: number; countries?: string[] }

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
export function customServices(config: Record<string, unknown>): CustomService[] {
  const raw = Array.isArray(config.services) ? config.services : [];
  return raw.map((s) => {
    const o = s as Record<string, unknown>;
    return { code: String(o.code ?? "").trim(), name: String(o.name ?? o.code ?? "").trim(), transitDays: Math.max(0, Math.round(num(o.transitDays, 2))), baseFee: Math.max(0, num(o.baseFee)), perKg: Math.max(0, num(o.perKg)),
      maxWeightKg: o.maxWeightKg === undefined || o.maxWeightKg === null || o.maxWeightKg === "" ? undefined : num(o.maxWeightKg), countries: Array.isArray(o.countries) ? o.countries.map((c) => String(c).toUpperCase()) : undefined };
  });
}
export const senderOf = (config: Record<string, unknown>): Address => {
  const s = (config.sender ?? {}) as Partial<Address>;
  return { name: s.name ?? "", street1: s.street1 ?? "", city: s.city ?? "", postalCode: s.postalCode ?? "", country: (s.country ?? "").toUpperCase(), company: s.company, street2: s.street2, province: s.province, phone: s.phone, email: s.email };
};

export function quote(config: Record<string, unknown>, req: ShipmentRequest): Rate[] {
  const kg = req.parcels.reduce((s, p) => s + p.weightKg, 0);
  return customServices(config)
    .filter((s) => (s.maxWeightKg === undefined || req.parcels.every((p) => p.weightKg <= s.maxWeightKg!)) && (!s.countries?.length || s.countries.includes(req.to.country.toUpperCase())))
    .map((s) => ({ service: s.code, serviceName: s.name, cost: Math.round((s.baseFee * req.parcels.length + s.perKg * kg) * 100) / 100, currency: "EUR", transitDays: s.transitDays, estimated: false }));
}

export const custom: CarrierAdapter = {
  kind: "custom", label: "Custom carrier (your own price table)", canVoid: false,
  fields: [
    { key: "trackingPrefix", label: "Tracking number prefix", placeholder: "TT", help: "Stokka makes the tracking numbers: prefix + date + a random number." },
    { key: "trackingUrlTemplate", label: "Tracking page link", placeholder: "https://courier.example/track?no={tracking}", help: "Optional. {tracking} is replaced by the tracking number." },
    { key: "labelFormat", label: "Label format (zpl or svg)", placeholder: "svg" },
  ],
  validate(config) {
    const s = customServices(config);
    if (!s.length) throw new CarrierError("Add at least one service with a price.", 422);
    for (const x of s) if (!/^[A-Za-z0-9_-]{1,20}$/.test(x.code) || !x.name) throw new CarrierError("Each service needs a short code (letters and digits) and a name.", 422);
    if (new Set(s.map((x) => x.code)).size !== s.length) throw new CarrierError("Two services share a code.", 422);
    const url = config.trackingUrlTemplate;
    if (url !== undefined && url !== "" && !(typeof url === "string" && /^https:\/\/[^\s{}]+\{tracking\}[^\s]*$|^https:\/\/[^\s{}]+$/.test(url))) throw new CarrierError("The tracking page link must start with https:// and may contain {tracking}.", 422);
    if (config.labelFormat !== undefined && config.labelFormat !== "" && !["zpl", "svg"].includes(String(config.labelFormat))) throw new CarrierError("Label format is zpl or svg.", 422);
    const f = senderOf(config);
    if (!f.name || !f.street1 || !f.city || !f.postalCode || f.country.length !== 2) throw new CarrierError("Fill in the sender address (name, street, city, postcode, 2-letter country).", 422);
  },
  async test(ctx) { custom.validate(ctx.config, ctx.credentials); return { ok: true, message: `${customServices(ctx.config).length} service(s) configured. Nothing to connect: quotes come from your price table.` }; },
  async rates(ctx, req) { return quote(ctx.config, req); },
  async create(ctx, req): Promise<CreatedShipment> {
    const rate = quote(ctx.config, req).find((r) => r.service === req.service);
    if (!rate) throw new CarrierError("That service does not apply to this parcel or destination.", 422);
    const prefix = String(ctx.config.trackingPrefix ?? "TT").replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "TT";
    const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, "");
    const fmt = (ctx.config.labelFormat === "zpl" ? "zpl" : "svg") as "zpl" | "svg";
    const run = String(randomInt(0, 1_000_000)).padStart(6, "0");
    return {
      carrierShipmentId: `${prefix}${stamp}${run}`, cost: rate.cost, currency: rate.currency,
      parcels: req.parcels.map((p, i) => {
        const tracking = `${prefix}${stamp}${run}${String(i + 1).padStart(2, "0")}`;
        return { code: p.code, tracking, label: renderLabel(fmt, { carrierName: String(ctx.config.name ?? "Carrier"), service: rate.serviceName, tracking, reference: req.reference, parcelNo: i + 1, parcels: req.parcels.length, weightKg: p.weightKg, from: req.from, to: req.to }) };
      }),
    };
  },
  async void() { /* nothing to cancel: the carrier is not connected */ },
  async track() { return []; },
  trackingUrl(config, tracking) { const t = config.trackingUrlTemplate; return typeof t === "string" && t ? t.replace("{tracking}", encodeURIComponent(tracking)) : null; },
};
