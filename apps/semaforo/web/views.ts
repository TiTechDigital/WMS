import { count, euro, euroExact, LIGHT_LABEL, percent, plural, together } from "../src/advice.ts";
import { evaluate, type CustomerSummary, type Light, type Order } from "../src/engine.ts";
import { payback } from "../src/payback.ts";
import { consolidate, smallOrderFee } from "../src/scenarios.ts";
import { lamp, readTyped } from "./check.ts";
import { csv, download, h, swap, type Kid } from "./dom.ts";
import { logo } from "./logo.ts";
import { day, model, monthName, period, state } from "./state.ts";

const money = (cents: number) => h("span", { class: cents < 0 && "neg" }, euro(cents));
const link = (c: string) => `#cliente-${[...model().groups.keys()].indexOf(c)}`;
const value = (o: Order) => o.lines.reduce((a, l) => a + l.revenueCents, 0);

interface Parts { goods: number; charged: number; labour: number; courier: number; returnsCost: number; money: number; result: number }

/** From what the ERP calls profit down to what is left: each cost is taken off where the previous one ended. */
function breakdown(t: Parts): HTMLElement {
  const start = Math.max(0, t.goods) + t.charged, low = Math.min(0, t.result, t.goods), span = start - low || 1, x = (v: number) => ((v - low) / span) * 100;
  let at = t.goods + t.charged;
  const row = (label: string, cents: number, from: number, to: number, cls: string, total = false) => {
    const a = Math.min(from, to), b = Math.max(from, to);
    return h("div", { class: total && "total", title: `${label}: ${euro(cents)}` }, h("span", null, label), h("div", { class: "track" }, h("span", { class: cls, style: `left:${x(a)}%;width:${x(b) - x(a)}%` }), low < 0 && h("i", { class: "zero", style: `left:${x(0)}%` })), h("span", { class: `num ${cents < 0 && total ? "neg" : ""}` }, euro(cents)));
  };
  const cut = (label: string, cents: number) => { if (!cents) return null; const from = at; at -= cents; return row(label, -cents, from, at, "cut"); };
  return h("div", { class: "bars" }, row("Guadagno sulla merce", t.goods, 0, t.goods, t.goods < 0 ? "loss" : ""), t.charged > 0 && row("Trasporto pagato dai clienti", t.charged, t.goods, at, ""),
    cut("Lavoro di magazzino", t.labour), cut("Corriere", t.courier), cut("Resi", t.returnsCost), cut("Attesa dei pagamenti", t.money), row("Resta davvero", t.result, 0, t.result, t.result < 0 ? "loss" : "", true));
}

/** The customers that leave the least. Only these, on one scale: next to the best ones the losses would be invisible. */
function people(list: CustomerSummary[]): HTMLElement {
  const shown = list.slice(0, 8), max = Math.max(0, ...shown.map((c) => c.result)), min = Math.min(0, ...shown.map((c) => c.result)), x = (v: number) => ((v - min) / (max - min || 1)) * 100;
  return h("div", { class: "people" }, shown.map((c) => h("a", { href: link(c.customer), title: `${c.customer}: ${euro(c.result)}` }, h("span", { class: "name" }, c.customer),
    h("div", { class: "track" }, h("span", { class: c.result < 0 && "loss", style: `left:${x(Math.min(0, c.result))}%;width:${x(Math.max(0, c.result)) - x(Math.min(0, c.result))}%` }), h("i", { class: "zero", style: `left:${x(0)}%` })), h("span", { class: "num" }, money(c.result)))));
}

function minimumTool(): HTMLElement {
  let min = 6000, fee = 600;
  const out = h("div", { "aria-live": "polite" });
  const labels = { min: h("span"), fee: h("span") };
  const draw = () => {
    const r = smallOrderFee(state.orders ?? [], state.settings, min, fee);
    swap(labels.min, euro(min)); swap(labels.fee, euroExact(fee));
    swap(out, h("strong", { class: "big" }, `${r.gain > 0 ? "+" : ""}${euro(r.gain)}`),
      h("p", null, r.orders ? `Nel periodo lo avrebbero pagato ${plural(r.orders, "ordine", "ordini")} di ${plural(r.customers, "cliente", "clienti")}.` : "Nessun ordine è sotto questa cifra."),
      r.stillLosing > 0 && h("p", { class: "soft" }, `${plural(r.stillLosing, "resterebbe comunque in perdita", "resterebbero comunque in perdita")}.`), h("p", { class: "soft small", style: "margin-top:8px" }, "Il conto suppone che i clienti ordinino come adesso."));
  };
  const slide = (id: string, label: string, v: HTMLElement, a: number, b: number, step: number, now: number, set: (n: number) => void) =>
    h("label", { style: "margin-top:16px" }, label, " ", v, h("input", { type: "range", id, min: a, max: b, step, value: now, oninput: (e: Event) => { set(+(e.target as HTMLInputElement).value); draw(); } }));
  draw();
  return h("div", { class: "whatif" }, h("div", null, h("h2", null, "E se facessi pagare il trasporto sugli ordini piccoli?"),
    slide("whatif-min", "Sotto", labels.min, 2000, 30000, 1000, min, (n) => { min = n; }), slide("whatif-fee", "Il cliente paga", labels.fee, 100, 2000, 50, fee, (n) => { fee = n; })), out);
}

/** What Semaforo itself was good for this month. */
function avoidedNote(): Kid {
  const live = state.live;
  if (!live) return null;
  const months = payback(live.avoided, live.priceCents, live.today), now = live.avoided.find((a) => a.month === live.today.slice(0, 7)), all = live.avoided.reduce((a, x) => a + x.cents, 0);
  const price = !live.priceCents ? "" : ` Semaforo costa ${euro(live.priceCents)} al mese${now ? (now.cents >= live.priceCents ? ": questo mese si è già ripagato" : `: per ripagarsi mancano ${euro(live.priceCents - now.cents)}`) : ""}.${live.guarantee ? " Se a fine mese ha evitato meno di quanto costa, quel mese non lo paghi." : ""}`;
  const outcome = { paid: "Si è ripagato", missed: live.guarantee ? "Non lo paghi" : "Non si è ripagato", open: "In corso" };
  return h("section", { class: "avoided" }, h("h2", null, now ? `${euro(now.cents)} di perdite evitate questo mese` : "Perdite evitate questo mese: ancora nessuna"),
    h("p", { class: "soft" }, now ? `${plural(now.orders, "ordine era in perdita ed è stato corretto", "ordini erano in perdita e sono stati corretti")} prima della conferma.${price}${live.avoided.length > 1 ? ` Dall'inizio: ${euro(all)}.` : ""}`
      : `Quando chi vende corregge un ordine rosso prima di confermarlo, la perdita evitata compare qui.${price}`),
    live.priceCents > 0 && months.length > 1 && h("details", null, h("summary", null, "Si paga da solo? Mese per mese"), h("table", { style: "max-width:560px" }, h("thead", null, h("tr", null, h("th", null, "Mese"), h("th", { class: "num" }, "Perdite evitate"), h("th", { class: "num" }, "Costo"), h("th", null, "Esito"))),
      h("tbody", null, months.map((m) => h("tr", null, h("td", null, monthName(m.month)), h("td", { class: "num" }, euro(m.cents)), h("td", { class: "num" }, euro(live.priceCents)), h("td", null, outcome[m.state])))))));
}

export function summaryView(): Kid {
  const m = model(), t = m.totals, losing = m.list.filter((c) => c.light === "red");
  const todo = m.list.filter((c) => c.light !== "green").map((c) => ({ c, a: m.advice(c) })).filter((x) => x.a.kind !== "none").sort((a, b) => b.a.gain - a.a.gain).slice(0, 6);
  const promise = together(todo.reduce((a, x) => a + x.a.gain, 0), todo.length);
  return [
    h("section", null, h("h1", null, t.lights.red ? `${plural(t.lights.red, "ordine", "ordini")} su ${count(t.orders)} in perdita: ${euro(-t.lost)}` : "Nessun ordine in perdita"),
      h("p", { class: "lead" }, `${period(m.first, m.last)}. ${t.goods > 0 ? `Il gestionale segna ${euro(t.goods)} di guadagno sulla merce, ne ${t.result < 0 ? "mancano" : "restano"} ${euro(Math.abs(t.result))}.` : ""}`),
      state.sample && h("p", { class: "note" }, "Azienda e clienti inventati, per farti vedere come funziona. ", h("a", { href: "#" }, "Carica i tuoi ordini")),
      state.notes.length > 0 && h("details", null, h("summary", null, "Cosa è rimasto fuori dai conti"), state.notes.map((n) => h("p", { class: "soft" }, n)))),
    avoidedNote(),
    h("section", { class: "two" }, h("div", null, h("h2", null, "Dove va il guadagno"), breakdown(t)),
      h("div", null, h("h2", null, losing.length ? plural(losing.length, "cliente ti costa più di quanto rende", "clienti ti costano più di quanto rendono") : "I clienti che rendono meno"), people(m.list), h("p", { class: "soft small", style: "margin-top:14px" }, `I migliori: ${m.list.slice(-3).reverse().map((c) => `${c.customer} ${euro(c.result)}`).join(", ")}.`))),
    todo.length > 0 && h("section", null, h("h2", null, "Da dove iniziare"), promise && h("p", { class: "soft", style: "margin-top:6px" }, promise), h("ul", { class: "todo" }, todo.map(({ c, a }) => h("li", null, lamp(c.light), h("a", { href: link(c.customer) }, h("strong", null, c.customer)), h("p", null, a.text))))),
    h("section", null, minimumTool()),
    h("section", { class: "row noprint" }, h("a", { class: "btn", href: "#rapporto" }, "Prepara il rapporto da stampare"), h("a", { class: "btn ghost", href: "#clienti" }, "Vedi tutti i clienti"))];
}

/** Buttons to filter by light. */
const lights = (now: Light | "", counts: Record<Light, number>, set: (l: Light | "") => void) => h("div", { class: "pick", role: "group", "aria-label": "Filtra per colore" },
  (["red", "yellow", "green"] as const).map((l) => h("button", { type: "button", "aria-pressed": String(now === l), onclick: () => set(now === l ? "" : l) }, lamp(l), `${LIGHT_LABEL[l]} ${counts[l]}`)));

type SortKey = "customer" | "orders" | "revenue" | "goods" | "result" | "pct" | "minimum";
const view = { search: "", light: "" as Light | "", sort: "result" as SortKey, up: true };
const PAGE = 100;

export function customersView(): Kid {
  const m = model(), body = h("div"), counts = { red: 0, yellow: 0, green: 0 };
  for (const c of m.list) counts[c.light]++;
  let limit = PAGE;
  const filters = h("div");
  const draw = () => {
    swap(filters, lights(view.light, counts, (l) => { view.light = l; limit = PAGE; draw(); }));
    const q = view.search.trim().toLowerCase(), key = view.sort;
    const list = m.list.filter((c) => (!view.light || c.light === view.light) && c.customer.toLowerCase().includes(q))
      .sort((a, b) => (key === "customer" ? a.customer.localeCompare(b.customer, "it") : (a[key] ?? Infinity) - (b[key] ?? Infinity)) * (view.up ? 1 : -1));
    const head = (k: SortKey, label: string, cls: string) => h("th", { class: cls, scope: "col", "aria-sort": key === k ? (view.up ? "ascending" : "descending") : null },
      h("button", { type: "button", onclick: () => { view.up = key === k ? !view.up : k === "customer" || k === "result" || k === "pct"; view.sort = k; draw(); } }, label));
    swap(body, list.length ? h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, ""), head("customer", "Cliente", ""), head("orders", "Ordini", "num"), head("revenue", "Venduto", "num wide"), head("goods", "Guadagno merce", "num wide"),
      head("result", "Resta", "num"), head("pct", "Sul venduto", "num wide"), head("minimum", "Ordine minimo", "num wide"))),
    h("tbody", null, list.slice(0, limit).map((c) => h("tr", { class: "go", onclick: () => { location.hash = link(c.customer); } }, h("td", null, lamp(c.light)), h("td", null, h("a", { href: link(c.customer) }, c.customer)), h("td", { class: "num" }, String(c.orders)),
      h("td", { class: "num wide" }, euro(c.revenue)), h("td", { class: "num wide" }, euro(c.goods)), h("td", { class: "num" }, money(c.result)), h("td", { class: "num wide" }, percent(c.pct)), h("td", { class: "num wide" }, c.minimum === null ? "Nessuno basta" : euro(c.minimum))))))
      : h("p", { class: "empty" }, "Nessun cliente con questi filtri."),
    list.length > limit && h("button", { class: "btn ghost more", type: "button", onclick: () => { limit += PAGE; draw(); } }, `Mostra altri ${Math.min(PAGE, list.length - limit)}`));
  };
  draw();
  const save = () => download("semaforo-clienti.csv", csv([["Cliente", "Stato", "Ordini", "Resi", "Venduto", "Guadagno merce", "Trasporto incassato", "Lavoro", "Corriere", "Costo resi", "Attesa pagamenti", "Resta", "Ordine medio", "Ordine minimo", "Consiglio"],
    ...m.list.map((c) => [c.customer, LIGHT_LABEL[c.light], c.orders, c.returns, ...[c.revenue, c.goods, c.charged, c.labour, c.courier, c.returnsCost, c.money, c.result, c.average].map((x) => x / 100), c.minimum === null ? "" : c.minimum / 100, m.advice(c).text])]));
  return h("section", null, h("div", { class: "row spread" }, h("h1", null, "Clienti"), h("button", { class: "btn ghost", type: "button", onclick: save }, "Scarica per Excel")),
    h("div", { class: "tools" }, h("label", null, "Cerca un cliente", h("input", { id: "search-customer", type: "search", value: view.search, oninput: (e: Event) => { view.search = (e.target as HTMLInputElement).value; limit = PAGE; draw(); } })), filters), body);
}

function ordersTable(orders: Order[], withCustomer: boolean): HTMLElement {
  const box = h("div");
  let limit = withCustomer ? PAGE : 25;
  const draw = () => swap(box, orders.length ? h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, ""), h("th", { scope: "col" }, "Ordine"), withCustomer && h("th", { scope: "col" }, "Cliente"), h("th", { scope: "col", class: "wide" }, "Data"), h("th", { scope: "col", class: "num" }, "Valore"),
    h("th", { scope: "col", class: "num wide" }, "Merce"), h("th", { scope: "col", class: "num wide" }, "Lavoro"), h("th", { scope: "col", class: "num wide" }, "Corriere"), h("th", { scope: "col", class: "num" }, "Resta"))),
  h("tbody", null, orders.slice(0, limit).map((o) => { const r = evaluate(o, state.settings); return h("tr", null, h("td", null, lamp(r.light)), h("td", null, o.id, o.isReturn && h("span", { class: "soft" }, " reso")), withCustomer && h("td", null, h("a", { href: link(o.customer) }, o.customer)),
    h("td", { class: "wide" }, day(o.date)), h("td", { class: "num" }, euroExact(value(o))), h("td", { class: "num wide" }, euroExact(r.goods)), h("td", { class: "num wide" }, euroExact(-r.labour)), h("td", { class: "num wide" }, euroExact(-r.courier)), h("td", { class: "num" }, h("span", { class: r.result < 0 && "neg" }, euroExact(r.result)))); })))
    : h("p", { class: "empty" }, "Nessun ordine con questi filtri."),
  orders.length > limit && h("button", { class: "btn ghost more", type: "button", onclick: () => { limit += PAGE; draw(); } }, `Mostra altri ${Math.min(PAGE, orders.length - limit)}`));
  draw();
  return box;
}

const orderFilter = { search: "", light: "red" as Light | "", newest: false };
export function ordersView(): Kid {
  const rated = (state.orders ?? []).map((o) => ({ o, r: evaluate(o, state.settings) })), body = h("div"), filters = h("div"), t = model().totals;
  const draw = () => {
    swap(filters, lights(orderFilter.light, t.lights, (l) => { orderFilter.light = l; draw(); }));
    const q = orderFilter.search.trim().toLowerCase();
    swap(body, ordersTable(rated.filter(({ o, r }) => (!orderFilter.light || (r.light === orderFilter.light && !o.isReturn)) && (o.id.toLowerCase().includes(q) || o.customer.toLowerCase().includes(q)))
      .sort((a, b) => (orderFilter.newest ? b.o.date.localeCompare(a.o.date) : a.r.result - b.r.result)).map((x) => x.o), true));
  };
  draw();
  return h("section", null, h("div", { class: "row spread" }, h("h1", null, "Ordini"), h("label", null, "Metti prima", h("select", { id: "order-sort", onchange: (e: Event) => { orderFilter.newest = (e.target as HTMLSelectElement).value === "new"; draw(); } },
    h("option", { value: "bad" }, "I peggiori"), h("option", { value: "new", selected: orderFilter.newest }, "I più recenti")))),
    h("div", { class: "tools" }, h("label", null, "Cerca un ordine o un cliente", h("input", { id: "search-order", type: "search", value: orderFilter.search, oninput: (e: Event) => { orderFilter.search = (e.target as HTMLInputElement).value; draw(); } })), filters), body);
}

export function customerView(index: number): Kid {
  const m = model(), name = [...m.groups.keys()][index], c = m.list.find((x) => x.customer === name), orders = name === undefined ? undefined : m.groups.get(name);
  if (!c || !orders) return h("section", null, h("h1", null, "Cliente non trovato"), h("p", { class: "lead" }, h("a", { href: "#clienti" }, "Torna ai clienti")));
  const a = m.advice(c), week = consolidate(orders, state.settings, "week"), month = consolidate(orders, state.settings, "month");
  const option = (label: string, deliveries: number, result: number, now = false) => h("tr", null, h("td", null, now ? h("strong", null, label) : label), h("td", { class: "num" }, String(deliveries)), h("td", { class: "num" }, money(result)));
  return [h("section", null, h("a", { class: "crumb", href: "#clienti" }, "Tutti i clienti"), h("div", { class: "row" }, lamp(c.light), h("h1", null, c.customer)),
    h("p", { class: "lead" }, `${plural(c.orders, "ordine", "ordini")} da ${euro(c.average)} in media, ${c.redOrders} in perdita. ${c.returns ? `${plural(c.returns, "reso", "resi")}. ` : ""}Paga dopo circa ${plural(c.daysToPay, "giorno", "giorni")}.`), a.kind !== "none" && h("p", { class: "note" }, h("strong", null, a.text))),
  h("section", { class: "two" }, h("div", null, h("h2", null, "Cosa ti lascia"), breakdown(c)),
    h("div", null, h("h2", null, "La stessa merce, con meno consegne"), h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, ""), h("th", { scope: "col", class: "num" }, "Consegne"), h("th", { scope: "col", class: "num" }, "Resta"))),
      h("tbody", null, option("Come adesso", week.deliveriesBefore, week.before, true), option("Una a settimana", week.deliveriesAfter, week.after), option("Una al mese", month.deliveriesAfter, month.after))),
    h("p", { style: "margin-top:16px" }, c.minimum === null ? "Con questi prezzi nessun ordine è abbastanza grande: serve rivedere i prezzi." : ["Un suo ordine smette di perdere da ", h("strong", null, euro(c.minimum)), " di merce."]))),
  h("section", null, h("h2", null, "I suoi ordini"), ordersTable([...orders].sort((x, y) => y.date.localeCompare(x.date)), false))];
}

export function reportView(): Kid {
  const m = model(), t = m.totals, s = state.settings, bad = m.list.filter((c) => c.light !== "green").slice(0, 25);
  return h("div", { class: "paper" },
    h("div", { class: "row noprint", style: "margin-bottom:28px" }, h("button", { class: "btn", type: "button", onclick: () => window.print() }, "Stampa o salva in PDF"), h("a", { class: "btn ghost", href: "#riepilogo" }, "Torna al riepilogo")),
    h("p", { class: "sign" }, logo(30), "Semaforo"),
    h("section", null, h("h1", null, "Quali clienti ti fanno perdere soldi"), h("p", { class: "lead" }, `${period(m.first, m.last)}. ${plural(t.orders, "ordine", "ordini")}, ${plural(m.list.length, "cliente", "clienti")}.${state.sample ? " Azienda e clienti inventati." : ""}`),
      h("p", { style: "margin-top:16px" }, `${plural(t.lights.red, "ordine è", "ordini sono")} in perdita per ${euro(t.lost)} in tutto. Della merce venduta il gestionale segna ${euro(t.goods)} di guadagno. Contando lavoro, corriere, resi e attesa dei pagamenti il risultato è ${euro(t.result)}.`), breakdown(t)),
    bad.length > 0 && h("section", null, h("h2", null, "Clienti da rivedere"), h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, ""), h("th", { scope: "col" }, "Cliente"), h("th", { scope: "col", class: "num" }, "Ordini"), h("th", { scope: "col", class: "num" }, "Resta"), h("th", { scope: "col" }, "Cosa provare"))),
      h("tbody", null, bad.map((c) => h("tr", null, h("td", null, lamp(c.light)), h("td", null, h("strong", null, c.customer)), h("td", { class: "num" }, String(c.orders)), h("td", { class: "num" }, money(c.result)), h("td", { class: "small" }, m.advice(c).text)))))),
    h("section", null, h("h2", null, "Come sono fatti i conti"), h("p", null, `Un'ora di magazzino costa ${euroExact(s.hourCents)}. Preparare un ordine richiede ${percent(s.minutesPerOrder).replace("%", "")} minuti, più ${percent(s.minutesPerLine).replace("%", "")} per articolo e ${percent(s.minutesPerPiece).replace("%", "")} per pezzo. `
      + `Il corriere costa ${s.tariffs.length ? `da ${euroExact(Math.min(...s.tariffs.map((x) => x.cents)))} a ${euroExact(Math.max(...s.tariffs.map((x) => x.cents)))} secondo il peso` : euroExact(s.courierCents)}, un reso ${euroExact(s.returnCents)}. L'attesa dei pagamenti vale il ${percent(s.moneyPct)} l'anno.`),
      h("p", { class: "soft", style: "margin-top:10px" }, "Dove mancano le misure vere questi valori sono stime dell'azienda: il risultato vale quanto sono giuste le stime."), state.notes.map((n) => h("p", { class: "soft" }, n))));
}
