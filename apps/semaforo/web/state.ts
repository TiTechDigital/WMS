import { customerAdvice, type CustomerAdvice } from "../src/advice.ts";
import { customers, DEFAULTS, groupByCustomer, totals, type CustomerSummary, type Order, type Settings, type Totals } from "../src/engine.ts";
import type { Facts } from "../src/position.ts";
import { cleanSettings } from "../src/settings.ts";

/** Set when the page is served by the service and the orders come from the ERP by themselves. */
export interface Live { name: string; today: string; lastSync: string | null; hourCents: number | null; facts: Facts; priceCents: number; guarantee: boolean; avoided: { month: string; orders: number; cents: number }[] }
export type Range = "90" | "365" | "all";
export interface State { orders: Order[] | null; everything: Order[]; range: Range; source: string; sample: boolean; notes: string[]; settings: Settings; live: Live | null }
const KEY = "semaforo.settings.v1";

function remembered(): Settings {
  try { const t = localStorage.getItem(KEY); return t ? cleanSettings(JSON.parse(t)) : { ...DEFAULTS }; } catch { return { ...DEFAULTS }; }
}
export const state: State = { orders: null, everything: [], range: "all", source: "", sample: false, notes: [], settings: remembered(), live: null };

export interface Model { totals: Totals; list: CustomerSummary[]; groups: Map<string, Order[]>; first: string; last: string; advice(c: CustomerSummary): CustomerAdvice }
let cache: Model | null = null;

export function model(): Model {
  if (cache) return cache;
  const orders = state.orders ?? [], s = state.settings, groups = groupByCustomer(orders), told = new Map<string, CustomerAdvice>();
  const dates = orders.map((o) => o.date).filter(Boolean).sort();
  return (cache = {
    totals: totals(orders, s), list: customers(orders, s), groups, first: dates[0] ?? "", last: dates.at(-1) ?? "",
    advice(c) {
      let a = told.get(c.customer);
      if (!a) told.set(c.customer, (a = customerAdvice(c, groups.get(c.customer) ?? [], s)));
      return a;
    },
  });
}

let sending: ReturnType<typeof setTimeout> | undefined;
export const trouble = { show: (_message: string): void => {} };

export function setSettings(next: Settings, remember = true): void {
  state.settings = cleanSettings(next);
  cache = null;
  if (!remember) return;
  if (state.live) {
    clearTimeout(sending);
    sending = setTimeout(() => {
      fetch("api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(state.settings) })
        .then((r) => trouble.show(r.ok ? "" : r.status === 401 ? "La sessione è finita: riapri Semaforo dal gestionale. L'ultima modifica non è stata salvata." : "L'ultima modifica non è stata salvata. Riprova."))
        .catch(() => trouble.show("Semaforo non è raggiungibile: l'ultima modifica non è stata salvata."));
    }, 300);
    return;
  }
  // The example must not overwrite what the person set for their own company.
  if (!state.sample) try { localStorage.setItem(KEY, JSON.stringify(state.settings)); } catch { /* private window: the settings last until the page closes */ }
}

const span = (orders: Order[]) => { const d = orders.map((o) => o.date).filter(Boolean).sort(); return d.length ? (Date.parse(d.at(-1)!) - Date.parse(d[0]!)) / 86_400_000 : 0; };
/** Choosing a period only makes sense when there is more than one season to choose from. */
export const hasRanges = () => span(state.everything) > 100;

export function setRange(range: Range): void {
  state.range = range;
  cache = null;
  if (range === "all") { state.orders = state.everything; return; }
  const end = state.live?.today ?? state.everything.map((o) => o.date).sort().at(-1) ?? "";
  const from = end ? new Date(Date.parse(end) - Number(range) * 86_400_000).toISOString().slice(0, 10) : "";
  state.orders = state.everything.filter((o) => o.date >= from);
}
export function setOrders(orders: Order[] | null, source: string, sample: boolean, notes: string[] = []): void {
  Object.assign(state, { orders, everything: orders ?? [], range: "all", source, sample, notes });
  if (!sample && !state.live) state.settings = remembered();
  cache = null;
}

const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
export const day = (d: string) => (d ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : "senza data");
export const period = (a: string, b: string) => (!a ? "Periodo non indicato" : a === b ? day(a) : `Dal ${day(a)} al ${day(b)}`);
export const monthName = (m: string) => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
