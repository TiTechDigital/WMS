import { customerAdvice, type CustomerAdvice } from "../src/advice.ts";
import { customers, DEFAULTS, groupByCustomer, totals, type CustomerSummary, type Order, type Settings, type Totals } from "../src/engine.ts";
import { cleanSettings } from "../src/settings.ts";

export interface State { orders: Order[] | null; source: string; sample: boolean; notes: string[]; settings: Settings }
const KEY = "semaforo.settings.v1";

function remembered(): Settings {
  try { const t = localStorage.getItem(KEY); return t ? cleanSettings(JSON.parse(t)) : { ...DEFAULTS }; } catch { return { ...DEFAULTS }; }
}
export const state: State = { orders: null, source: "", sample: false, notes: [], settings: remembered() };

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

export function setSettings(next: Settings, remember = true): void {
  state.settings = cleanSettings(next);
  cache = null;
  // The example must not overwrite what the person set for their own company.
  if (remember && !state.sample) try { localStorage.setItem(KEY, JSON.stringify(state.settings)); } catch { /* private window: the settings last until the page closes */ }
}
export function setOrders(orders: Order[] | null, source: string, sample: boolean, notes: string[] = []): void {
  Object.assign(state, { orders, source, sample, notes });
  if (!sample) state.settings = remembered();
  cache = null;
}

const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
export const day = (d: string) => (d ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : "senza data");
export const period = (a: string, b: string) => (!a ? "Periodo non indicato" : a === b ? day(a) : `Dal ${day(a)} al ${day(b)}`);
