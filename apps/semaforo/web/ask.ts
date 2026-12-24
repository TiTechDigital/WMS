/** The "Posso?" page: four questions, one light, and the figures behind it. */
import { count, euro } from "../src/advice.ts";
import { askCustomer, askDiscount, askHire, askStock, caveats, type Answer, type Check, type CustomerAsk, type DiscountAsk, type HireAsk, type StockAsk } from "../src/ask.ts";
import type { Firm, Order, Settings } from "../src/engine.ts";
import { MONTH, NO_FACTS, position, type Known, type Position } from "../src/position.ts";
import { lamp, readTyped } from "./check.ts";
import { h, swap, type Kid } from "./dom.ts";
import { day, setSettings, state } from "./state.ts";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0), show = (n: number) => String(Math.round(n * 100) / 100).replace(".", ","), sorted = (xs: string[]) => xs.sort((a, b) => a.localeCompare(b, "it"));
const today = () => state.live?.today ?? state.everything.reduce((a, o) => (o.date > a ? o.date : a), "");
const recent = () => { const end = today(), from = end && new Date(Date.parse(end) - 83 * 86_400_000).toISOString().slice(0, 10); return state.everything.filter((o) => o.date >= from && o.date <= end); };
const stand = () => position(state.everything, state.settings, state.live?.facts ?? NO_FACTS, today());

interface Field { key: string; label: string; unit?: string; cents?: boolean; min?: number }
type Values = Record<string, number>;
interface Question { id: string; label: string; fields: Field[]; pick?: { label: string; first: string; names(): string[]; fill?(name: string, p: Position): Values }; start(p: Position): Values; answer(a: Values, picked: string, s: Settings, p: Position): Answer<object> }

const typical = (orders: Order[], p: Position): Values => {
  const sold = orders.filter((o) => !o.isReturn), mean = (f: (o: Order) => number) => (sold.length ? sum(sold.map(f)) / sold.length : 0), of = (f: (l: Order["lines"][number]) => number) => mean((o) => sum(o.lines.map(f)));
  const heavy = sold.filter((o) => o.weightKg != null);
  const euros = (cents: number) => Math.round(cents / 100) * 100;
  return { valueCents: euros(of((l) => l.revenueCents)), costCents: euros(of((l) => l.costCents)), lines: Math.max(1, Math.round(of(() => 1))), pieces: Math.round(of((l) => l.qty)),
    weightKg: heavy.length ? Math.round((sum(heavy.map((o) => o.weightKg!)) / heavy.length) * 10) / 10 : 0, chargedCents: Math.round(mean((o) => o.chargedCents ?? 0)), days: Math.round(mean((o) => o.daysToPay ?? state.settings.defaultDaysToPay)), ordersPerMonth: Math.max(1, Math.round((sold.length / (p.weeks || 1)) * MONTH)) };
};

const QUESTIONS: Question[] = [
  { id: "posso-cliente", label: "prendere questo cliente?",
    fields: [{ key: "ordersPerMonth", label: "Ordini al mese", min: 0.1 }, { key: "days", label: "Paga dopo", unit: "giorni" }, { key: "valueCents", label: "Valore di un ordine", unit: "€", cents: true, min: 1 }, { key: "costCents", label: "Quanto ti costa la merce", unit: "€", cents: true },
      { key: "lines", label: "Articoli diversi" }, { key: "pieces", label: "Pezzi in tutto" }, { key: "weightKg", label: "Peso", unit: "kg" }, { key: "chargedCents", label: "Trasporto che paga lui", unit: "€", cents: true }],
    pick: { label: "Somiglia a un cliente che hai già?", first: "No, usa un ordine medio", names: () => [...new Set(recent().filter((o) => !o.isReturn).map((o) => o.customer))], fill: (name, p) => (name ? typical(recent().filter((o) => o.customer === name), p) : { ...typical(recent(), p), ordersPerMonth: 20, chargedCents: 0 }) },
    start: (p): Values => (p.orders ? { ...typical(recent(), p), ordersPerMonth: 20, chargedCents: 0 } : { ordersPerMonth: 20, valueCents: 15000, costCents: 11000, lines: 3, pieces: 10, weightKg: 5, chargedCents: 0, days: 60 }),
    answer: (a, _, s, p) => askCustomer(a as unknown as CustomerAsk, s, p) },
  { id: "posso-assumo", label: "assumere una persona?",
    fields: [{ key: "grossMonthCents", label: "Lordo al mese", unit: "€", cents: true, min: 1 }, { key: "weekHours", label: "Ore a settimana", unit: "ore", min: 1 }, { key: "months", label: "Mensilità", min: 1 }, { key: "contributionsPct", label: "Contributi a carico tuo", unit: "%" }, { key: "startMonths", label: "Mesi prima che renda", unit: "mesi" }],
    start: () => ({ grossMonthCents: 170_000, weekHours: 40, months: 14, contributionsPct: 30, startMonths: 3 }), answer: (a, _, s, p) => askHire(a as unknown as HireAsk, s, p) },
  { id: "posso-sconto", label: "fare questo sconto?",
    fields: [{ key: "pct", label: "Sconto", unit: "%", min: 0.1 }, { key: "morePct", label: "Quanto compra in più", unit: "%" }],
    pick: { label: "A chi?", first: "A tutti i clienti", names: () => [...new Set(recent().filter((o) => !o.isReturn).map((o) => o.customer))] },
    start: () => ({ pct: 5, morePct: 0 }), answer: (a, who, s, p) => askDiscount(a as unknown as DiscountAsk, recent().filter((o) => !who || o.customer === who), s, p) },
  { id: "posso-stock", label: "comprare questo stock?",
    fields: [{ key: "pieces", label: "Pezzi", min: 1 }, { key: "priceCents", label: "Prezzo offerto, a pezzo", unit: "€", cents: true, min: 1 }, { key: "usualCents", label: "Prezzo solito, a pezzo", unit: "€", cents: true, min: 1 }, { key: "perMonth", label: "Ne vendi al mese", unit: "pezzi" }, { key: "payDays", label: "Paghi dopo", unit: "giorni" }],
    pick: { label: "Quale articolo?", first: "Uno che non vendo ancora", names: () => [...new Set(recent().flatMap((o) => o.lines.map((l) => l.item)))], fill: (name, p): Values => {
      const lines = recent().filter((o) => !o.isReturn).flatMap((o) => o.lines).filter((l) => l.item === name), pieces = sum(lines.map((l) => l.qty)), usual = pieces ? Math.round(sum(lines.map((l) => l.costCents)) / pieces) : 0;
      return usual ? { usualCents: usual, priceCents: Math.round(usual * 0.9), perMonth: Math.round((pieces / (p.weeks || 1)) * MONTH) } : { perMonth: 0 };
    } },
    start: (p) => ({ pieces: 1000, priceCents: 380, usualCents: 430, perMonth: 250, payDays: Math.round(p.supplierDays.value) }), answer: (a, _, s, p) => askStock(a as unknown as StockAsk, s, p) },
];
export const isAsk = (page: string) => page === "posso" || QUESTIONS.some((q) => q.id === page);

/** What the person typed for each question. Kept while they move between pages, thrown away with the data it came from. */
let typed: Record<string, { text: Record<string, string>; picked: string; touched: boolean; before: Record<string, string> | null }> = {}, typedFor: Order[] | null = null;
const written = (q: Question, v: Values): Record<string, string> => Object.fromEntries(q.fields.filter((f) => v[f.key] !== undefined).map((f) => [f.key, show(v[f.key]! / (f.cents ? 100 : 1))]));
const NAMES: Record<Check["about"], string> = { money: "Soldi", hours: "Ore", cash: "Cassa" };

export function askView(page: string, refresh: () => void): Kid {
  if (typedFor !== state.everything) { typed = {}; typedFor = state.everything; }
  const q = QUESTIONS.find((x) => x.id === page) ?? QUESTIONS[0]!, p = stand(), mine = (typed[q.id] ??= { text: written(q, q.start(p)), picked: "", touched: false, before: null });
  const signal = h("div", { class: "signal", "aria-live": "polite" }), trust = h("div"), inputs = new Map<string, HTMLInputElement>();
  const set = (v: Values) => { Object.assign(mine.text, written(q, v)); for (const [k, el] of inputs) el.value = mine.text[k] ?? ""; };

  const draw = () => {
    const values: Values = {};
    for (const f of q.fields) values[f.key] = Math.max(0, readTyped(mine.text[f.key] ?? "") ?? 0) * (f.cents ? 100 : 1);
    const missing = q.fields.find((f) => f.min !== undefined && values[f.key]! < f.min);
    if (missing) { swap(trust); return swap(signal, h("div", { class: "housing" }, h("i"), h("i"), h("i")), h("div", null, h("h2", null, `Scrivi: ${missing.label.toLowerCase()}`))); }
    const a = q.answer(values, mine.picked, state.settings, p);
    const unknown = a.checks.some((c) => c.light === "unknown");
    swap(signal,
      h("div", { class: `housing ${a.light}`, role: "img", "aria-label": { red: "Rosso", yellow: "Giallo", green: "Verde" }[a.light] }, h("i"), h("i"), h("i")),
      h("div", null, h("h2", null, a.title),
        h("ul", { class: "checks" }, a.checks.map((c) => h("li", null, c.light === "unknown" ? h("span", { class: "lamp", role: "img", "aria-label": "Non si sa" }, h("i"), h("i"), h("i")) : lamp(c.light), h("div", null, h("strong", null, NAMES[c.about]), " ", c.text)))),
        unknown && h("p", { class: "ways" }, h("button", { type: "button", onclick: () => { const el = document.querySelector<HTMLInputElement>("#firm input:placeholder-shown.missing") ?? document.querySelector<HTMLInputElement>("#firm input"); el?.scrollIntoView({ block: "center" }); el?.focus({ preventScroll: true }); } }, "Scrivi i numeri che mancano")),
        a.suggestions.length > 0 && h("div", { class: "ways" }, h("h3", null, "Cosa cambiare"), a.suggestions.map((x) => h("button", { type: "button", title: "Prova", onclick: () => { mine.before ??= { ...mine.text }; set(x.change as Values); draw(); } }, lamp(x.light), h("span", null, x.text)))),
        mine.before && h("p", { class: "ways" }, h("button", { type: "button", onclick: () => { mine.text = mine.before!; mine.before = null; set({}); draw(); } }, "Torna ai tuoi numeri")),
        h("dl", null, a.lines.map(([label, cents], i) => { const last = i === a.lines.length - 1; return [h("dt", { class: last && "sum" }, label), h("dd", { class: last && "sum" }, euro(cents))]; }))));
    const doubts = caveats(p, state.settings, state.live?.hourCents != null && state.live.hourCents === state.settings.hourCents);
    swap(trust, doubts.length > 0 && [h("h2", null, "Quanto è precisa"), h("ul", { class: "plain" }, doubts.map((t) => h("li", null, t)))]);
  };

  const field = (f: Field) => {
    const el = h("input", { id: `ask-${f.key}`, value: mine.text[f.key], autocomplete: "off", inputmode: "decimal", oninput: () => { mine.text[f.key] = el.value; mine.touched = true; mine.before = null; draw(); } });
    inputs.set(f.key, el);
    return h("label", null, f.label, h("span", { class: "unit" }, el, f.unit && h("b", null, f.unit)));
  };
  const pick = q.pick && h("label", { class: "full" }, q.pick.label, h("select", { id: "ask-pick", onchange: (e: Event) => { mine.picked = (e.target as HTMLSelectElement).value; mine.touched = true; mine.before = null; if (q.pick!.fill) set(q.pick!.fill(mine.picked, p)); draw(); } },
    h("option", { value: "" }, q.pick.first), sorted(q.pick.names()).map((n) => h("option", { value: n, selected: n === mine.picked }, n))));
  draw();
  return [
    h("section", null, h("h1", null, "Posso…"),
      h("div", { class: "pick ask" }, QUESTIONS.map((x) => h("a", { href: `#${x.id}`, "aria-current": x === q && "page" }, x.label))),
      state.sample && h("p", { class: "note" }, "Azienda inventata, anche la cassa e le ore. ", h("a", { href: "#" }, "Carica i tuoi ordini")),
      h("div", { class: "check", style: "margin-top:24px" }, h("div", { class: "fields" }, pick, q.fields.map(field), h("p", { class: "hint full" }, !mine.touched && "Numeri di partenza: cambiali con i tuoi. ", "Prezzi senza IVA.")), signal)),
    h("section", { class: "two" }, firmView(p, refresh), trust)];
}

const FROM: Record<Known["from"], string> = { typed: "Scritto da te", erp: "Dal gestionale", hr: "Da TiTech HR", usual: "Valore di partenza", unknown: "Manca" };

/** The company's own figures. An empty box goes back to what the other programs say. */
function firmView(p: Position, refresh: () => void): HTMLElement {
  const firm = state.settings.firm, s = state.settings;
  const field = (k: Exclude<keyof Firm, "cashOn">, label: string, unit: string, help: string, known?: Known) => {
    const scale = k.endsWith("Cents") ? 100 : 1, own = known ? firm[k] : (firm[k] as number), missing = known?.from === "unknown";
    return h("label", null, label, h("small", null, help), h("span", { class: "unit" }, h("input", { id: `firm-${k}`, class: missing && "missing", inputmode: k === "cashCents" ? "text" : "decimal", autocomplete: "off", value: own === null ? "" : show(own / scale), placeholder: known && known.value !== null ? show(known.value / scale) : " ",
      onchange: (e: Event) => {
        const v = readTyped((e.target as HTMLInputElement).value), next = v === null ? (known ? null : 0) : v * scale;
        setSettings({ ...s, firm: { ...firm, [k]: next, ...(k === "cashCents" ? { cashOn: next === null ? "" : new Date().toLocaleDateString("sv-SE") } : {}) } });
        refresh();
      } }), h("b", null, unit)), known && h("small", { class: missing && "error" }, k === "cashCents" && known.from === "typed" && firm.cashOn ? `Scritto da te il ${day(firm.cashOn)}` : FROM[known.from]));
  };
  const low = p.lowest;
  return h("div", { id: "firm" }, h("h2", null, "I numeri della tua azienda"),
    h("div", { class: "set" },
      field("cashCents", "Soldi in banca e in cassa", "€", "Oggi", p.cash), field("creditCents", "Fido ancora libero", "€", "Quanto la banca ti lascia usare"),
      field("fixedMonthCents", "Uscite fisse al mese", "€", "Stipendi, affitto, rate, tasse", p.fixed), field("weekHours", "Ore di magazzino a settimana", "ore", "Di tutte le persone insieme", p.weekHours),
      field("otherWorkPct", "Ore per altri lavori", "%", "Arrivi, inventari, pulizia"), field("supplierDays", "Paghi i fornitori dopo", "giorni", "In media", p.supplierDays), field("stockDays", "La merce resta ferma", "giorni", "Prima di essere venduta", p.stockDays)),
    h("ul", { class: "plain" },
      low && low.withBills && h("li", null, `Soldi davvero liberi: ${euro(low.cents)}. È il punto più basso delle prossime settimane, il ${day(low.day)}, contando le fatture già aperte${p.fixed.value === null ? "" : " e le uscite fisse"}.`),
      p.capacity !== null && p.free !== null && h("li", null, p.free >= 0 ? `Ore libere in media: ${count(Math.round(p.free))} a settimana. Gli ordini ne occupano ${count(Math.round(p.orderHours))} su ${count(Math.round(p.capacity))}.` : `Gli ordini occupano ${count(Math.round(p.orderHours))} ore a settimana e ne hai ${count(Math.round(p.capacity))}: sei già oltre.`)));
}
