import { CarrierError, type Address, type FieldDef, type TrackStatus } from "./types.js";
import { customServices, quote } from "./custom.js";

export const senderFields: FieldDef[] = []; // the sender address is edited as one block in the UI and lives in config.sender

export function need(credentials: Record<string, string>, keys: string[], config: Record<string, unknown> = {}, cfgKeys: string[] = []) {
  for (const k of keys) if (!credentials[k]?.trim()) throw new CarrierError(`Missing ${k}.`, 422);
  for (const k of cfgKeys) if (!String(config[k] ?? "").trim()) throw new CarrierError(`Missing ${k}.`, 422);
}
export function needSender(config: Record<string, unknown>) {
  const s = (config.sender ?? {}) as Partial<Address>;
  if (!s.name || !s.street1 || !s.city || !s.postalCode || String(s.country ?? "").length !== 2) throw new CarrierError("Fill in the sender address (name, street, city, postcode, 2-letter country).", 422);
}
/** GLS and BRT have no public rate-quote API. Their quotes come from the price table the customer typed in from their contract (marked "estimated"). */
export function tableRates(config: Record<string, unknown>, req: Parameters<typeof quote>[1], fallback: { code: string; name: string }) {
  const hasTable = customServices(config).length > 0;
  const rates = hasTable ? quote(config, req) : [{ service: fallback.code, serviceName: fallback.name, cost: 0, currency: "EUR", transitDays: null as number | null, estimated: true }];
  return rates.map((r) => ({ ...r, estimated: true }));
}
export function mapStatus(text: string): TrackStatus {
  const t = text.toLowerCase();
  if (/deliver|consegnat|consegna effettuata/.test(t) && !/out for|in consegna|attempt|tentat|not deliver/.test(t)) return "delivered";
  if (/out for delivery|in consegna|with courier|on vehicle/.test(t)) return "out_for_delivery";
  if (/return|reso|rientro|sender/.test(t)) return "returned";
  if (/exception|fail|attempt|tentat|giacenza|damag|delay|held|refus|undeliver|not deliver/.test(t)) return "exception";
  if (/label|created|booked|registered|pickup scheduled|spedizione creata|manifest/.test(t)) return "created";
  return "in_transit";
}
export const isoDate = (d = new Date()) => d.toISOString().slice(0, 10);
export const money = (n: unknown) => { const v = Number(n); return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0; };
