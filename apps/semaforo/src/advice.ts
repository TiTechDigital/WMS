/** The sentences. One place, so the page, the ERP and the weekly message say the same thing. */
import type { Advice, CustomerSummary, Light, Order, Outcome, Settings } from "./engine.ts";
import { consolidate, type Scenario } from "./scenarios.ts";

const eur0 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0, useGrouping: "always" });
const eur2 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });
const minus = (t: string) => t.replace("-", "−");
/** Whole euros, for sums over many orders. */
export const euro = (cents: number) => minus(eur0.format(Math.round(cents / 100) || 0));
/** Euros and cents, for a single order. */
export const euroExact = (cents: number) => minus(eur2.format(cents / 100 || 0));
export const percent = (n: number) => minus(new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 }).format(n || 0)) + "%";
export const count = (n: number) => new Intl.NumberFormat("it-IT", { useGrouping: "always" }).format(n);
export const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

export const LIGHT_LABEL: Record<Light, string> = { red: "In perdita", yellow: "Al limite", green: "Conviene" };

export function verdict(r: Outcome): string {
  if (r.light === "red") return `Con questo ordine perdi ${euroExact(-r.result)}`;
  if (r.light === "yellow") return r.result === 0 ? "Con questo ordine vai in pari" : `Con questo ordine restano solo ${euroExact(r.result)}`;
  return `Con questo ordine guadagni ${euroExact(r.result)}`;
}

/** What to do about one order. Shown to whoever takes the order, so it never mentions cost or margin. */
export function orderAdvice(a: Advice | null, light: Light): string[] {
  if (!a) return [];
  const goal = light === "red" ? "non perdere" : "guadagnare";
  const out: string[] = [];
  if (a.amount !== null) out.push(`Arriva almeno a ${euro(a.amount)} di merce per ${goal}.`);
  if (a.surcharge > 0) out.push(`${out.length ? "Oppure fai" : "Fai"} pagare ${euroExact(a.surcharge)} di trasporto.`);
  if (a.amount === null && a.pricePct > 0) out.push(`Aumentare la quantità non basta: serve un prezzo più alto del ${percent(a.pricePct)}.`);
  return out;
}

export interface CustomerAdvice { kind: "price" | "returns" | "weekly" | "monthly" | "minimum" | "none"; text: string; gain: number }

/** The one thing to try first with a customer. */
export function customerAdvice(c: CustomerSummary, orders: Order[], s: Settings): CustomerAdvice {
  if (c.light === "green") return { kind: "none", text: "Va bene così.", gain: 0 };
  if (c.goods <= 0) return { kind: "price", text: "La merce esce sotto costo: rivedi i prezzi prima di tutto.", gain: -c.goods };
  if (c.result < 0 && c.returnsCost > (c.labour + c.courier) * 0.5 && c.returns >= 2)
    return { kind: "returns", text: `${plural(c.returns, "reso costa", "resi costano")} ${euro(c.returnsCost)}: capisci perché rimanda la merce.`, gain: c.returnsCost };
  const good = (x: Scenario) => x.deliveriesAfter < x.deliveriesBefore && x.after > x.before && (c.result >= 0 || x.after >= 0);
  for (const [every, kind, words] of [["week", "weekly", "Una consegna a settimana"], ["month", "monthly", "Una consegna al mese"]] as const) {
    const x = consolidate(orders, s, every);
    if (good(x)) return { kind, text: `${words}: ${x.deliveriesAfter} invece di ${x.deliveriesBefore}. Da ${euro(x.before)} a ${euro(x.after)}.`, gain: x.after - x.before };
  }
  if (c.minimum !== null && c.minimum > c.average) return { kind: "minimum", text: `Chiedi un ordine minimo di ${euro(c.minimum)}: oggi in media ne fa ${euro(c.average)}.`, gain: Math.max(0, -c.result) };
  if (c.result < 0 && c.revenue > 0) return { kind: "price", text: `Serve un aumento del ${percent(Math.ceil((-c.result / c.revenue) * 1000) / 10)} sui prezzi.`, gain: -c.result };
  return { kind: "none", text: "È vicino al limite: tienilo d'occhio.", gain: 0 };
}

/** What following all these pieces of advice would leave. Nothing to promise when it is less than one euro. */
export const together = (gain: number, customers: number): string | null => gain < 100 ? null
  : `Se funziona con ${customers === 1 ? "questo cliente" : "tutti questi clienti"}, in un periodo come questo restano circa ${euro(gain)} in più.`;
