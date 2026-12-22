import { euroExact, LIGHT_LABEL, orderAdvice, verdict } from "../src/advice.ts";
import { adviseOrder, evaluate, returnsPerOrder, type Order } from "../src/engine.ts";
import { parseNumber } from "../src/import.ts";
import { h, swap } from "./dom.ts";
import { model, state } from "./state.ts";

export const lamp = (light: string) => h("span", { class: `lamp ${light}`, role: "img", "aria-label": LIGHT_LABEL[light as keyof typeof LIGHT_LABEL] }, h("i"), h("i"), h("i"));

/** What the person typed. Kept while they move between pages. */
const typed: Record<string, string> = { customer: "", value: "60", cost: "48", lines: "2", pieces: "6", weight: "4", charged: "0" };
let example = true;

/** Reads "90,50", "90.50" and "1.200": a lone dot is a decimal point unless exactly three digits follow it. */
export function readTyped(t: string): number | null {
  const s = t.trim();
  return /^\d+\.\d{1,2}$/.test(s) ? Number(s) : parseNumber(s, "comma");
}

/** The traffic light with its form. It works with no data at all, and better with the customer's own history. */
export function orderCheck(): HTMLElement {
  const signal = h("div", { class: "signal", "aria-live": "polite" });
  const draw = () => {
    const n = (k: string) => Math.max(0, readTyped(typed[k] ?? "") ?? 0), s = state.settings;
    const customer = (typed.customer ?? "").trim(), history = model().groups.get(customer);
    const known = history ? model().list.find((c) => c.customer === customer) : undefined;
    const lines = Math.max(1, Math.round(n("lines"))), value = Math.round(n("value") * 100), cost = Math.round(n("cost") * 100);
    if (!value) return swap(signal, h("div", { class: "housing" }, h("i"), h("i"), h("i")), h("div", null, h("h2", null, "Scrivi quanto vale l'ordine")));
    const order: Order = {
      id: "", customer, date: "", weightKg: n("weight") || null, chargedCents: Math.round(n("charged") * 100), daysToPay: known?.daysToPay ?? null,
      lines: Array.from({ length: lines }, (_, i) => ({ item: String(i), qty: Math.max(lines, n("pieces")) / lines, revenueCents: Math.floor(value / lines) + (i ? 0 : value % lines), costCents: Math.floor(cost / lines) + (i ? 0 : cost % lines) })),
    };
    const extra = history ? returnsPerOrder(history, s) : 0, r = evaluate(order, s, extra);
    const line = (label: string, cents: number, sum = false) => (cents || sum ? [h("dt", { class: sum && "sum" }, label), h("dd", { class: sum && "sum" }, (cents > 0 ? "+" : "") + euroExact(cents))] : null);
    swap(signal,
      h("div", { class: `housing ${r.light}`, role: "img", "aria-label": LIGHT_LABEL[r.light] }, h("i"), h("i"), h("i")),
      h("div", null, h("h2", null, verdict(r)), h("ul", null, orderAdvice(adviseOrder(order, s, extra), r.light).map((t) => h("li", null, t))),
        h("dl", null, line("Guadagno sulla merce", r.goods), line("Trasporto pagato dal cliente", r.charged), line(`Lavoro, ${Math.round(r.minutes)} minuti`, -r.labour), line("Corriere", -r.courier),
          line("Resi di questo cliente", -r.returns), line(`Incasso dopo ${Math.round(order.daysToPay ?? s.defaultDaysToPay)} giorni`, -r.money), line("Resta", r.result, true))));
  };
  const field = (k: string, label: string, unit = "", cls = "", list = "") => h("label", { class: cls }, label,
    h("span", { class: "unit" }, h("input", { id: `check-${k}`, value: typed[k], autocomplete: "off", inputmode: k === "customer" ? "text" : "decimal", list: list || null,
      placeholder: k === "customer" ? "Facoltativo" : null, oninput: (e: Event) => { typed[k] = (e.target as HTMLInputElement).value; example = false; draw(); } }), unit && h("b", null, unit)));
  draw();
  const names = model().list.map((c) => c.customer).sort((a, b) => a.localeCompare(b, "it"));
  return h("div", { class: "check" },
    h("div", { class: "fields" },
      names.length > 0 && [field("customer", "Cliente", "", "full", "check-names"), h("datalist", { id: "check-names" }, names.map((n) => h("option", { value: n })))],
      field("value", "Valore dell'ordine", "€"), field("cost", "Quanto ti costa la merce", "€"), field("lines", "Articoli diversi"), field("pieces", "Pezzi in tutto"), field("weight", "Peso", "kg"), field("charged", "Trasporto che paga lui", "€"),
      h("p", { class: "hint full" }, example && "Numeri di esempio: cambiali con i tuoi. ", "Prezzi senza IVA.")),
    signal);
}
