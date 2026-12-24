/**
 * "Posso?": may I take this customer, hire, give this discount, buy this stock?
 * Every answer looks at money, hours and cash. What is not known is said, and never counts as a yes.
 */
import { euro, percent, plural } from "./advice.ts";
import { adviseOrder, evaluate, plainOrder, type Light, type Order, type Settings } from "./engine.ts";
import { MONTH, type Position } from "./position.ts";
import { yearlyCost } from "./scenarios.ts";

export interface Check {
  about: "money" | "hours" | "cash";
  light: Light | "unknown";
  text: string;
  /** How the title goes on: "Sì, ma ...". */
  but: string;
}
export interface Suggestion<A> { text: string; light: Light; change: Partial<A> }
export interface Answer<A> { light: Light; title: string; checks: Check[]; suggestions: Suggestion<A>[]; lines: [string, number][] }
interface Judged { light: Light; checks: Check[]; lines: [string, number][] }

const RANK = { red: 0, unknown: 1, yellow: 1, green: 2 } as const, LIGHTS = ["red", "yellow", "green"] as const;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const worst = (checks: Check[]): Light => LIGHTS[Math.min(...checks.map((c) => RANK[c.light]))]!;
const judged = (checks: (Check | null)[], lines: [string, number][]): Judged => { const c = checks.filter((x) => x !== null); return { light: worst(c), checks: c, lines }; };
const number = (n: number) => String(n < 10 ? Math.round(n * 10) / 10 : Math.round(n)).replace(".", ",");
export const hours = (n: number): string => `${number(n)} ${number(n) === "1" ? "ora" : "ore"}`;

// ---- The two checks every question shares ----

function hoursCheck(p: Position, need: number): Check {
  const what = `Servono ${hours(need)} di magazzino a settimana`, base = { about: "hours" } as const;
  if (p.free === null || p.capacity === null) return { ...base, light: "unknown", but: "se hai le ore", text: `${what}. ${p.weeks ? "Scrivi quante ne lavorate in tutto e ti dico se ci stanno." : "Senza ordini da guardare non so quante ne hai libere."}` };
  const free = Math.max(0, p.free);
  if (need > free) return { ...base, light: "yellow", but: `ti mancano ${hours(need - free)} a settimana`, text: `${what} e ${free < 0.05 ? "non ne hai di libere" : `ne hai libere ${number(free)}`}.` };
  const full = p.perWeek.filter((h) => h + need > p.capacity!).length;
  if (full * 4 >= p.perWeek.length && full > 0) return { ...base, light: "yellow", but: "nelle settimane piene non ci stai", text: `${what} e in media ne hai libere ${number(free)}, ma in ${full} settimane su ${p.perWeek.length} non sarebbero bastate.` };
  return { ...base, light: "green", but: "", text: `${what} e ne hai libere ${number(free)}.` };
}

function cashCheck(p: Position, advance: number): Check {
  const base = { about: "cash" } as const, what = `Devi anticipare circa ${euro(advance)}`;
  if (advance <= 0) return { ...base, light: "green", but: "", text: "Non devi anticipare soldi." };
  if (!p.lowest) return { ...base, light: "unknown", but: "se hai i soldi", text: `${what}. Scrivi quanto hai in banca e ti dico se bastano.` };
  const own = Math.max(0, p.lowest.cents), all = p.lowest.cents + p.creditCents;
  if (advance > all) return { ...base, light: "red", but: `ti mancano ${euro(advance - Math.max(0, all))}`, text: all > 0 ? `${what} e ne hai liberi ${euro(all)}${p.creditCents ? ", fido compreso" : ""}.` : `${what}, ma la cassa è già scoperta.` };
  if (advance > own) return { ...base, light: "yellow", but: "devi usare il fido", text: `${what}: ${euro(own)} sono tuoi, il resto è fido.` };
  if (advance > own / 2) return { ...base, light: "yellow", but: "resti con poca cassa", text: `${what} e ne hai liberi ${euro(own)}: più della metà.` };
  return { ...base, light: "green", but: "", text: `${what} e ne hai liberi ${euro(own)}.` };
}

/** Goods paid before the customer pays them, at the worst moment. Orders are whole, so a few large ones weigh more than an average would say. */
function advanceFor(p: Position, ordersPerMonth: number, goods: number, courier: number, days: number): number {
  const waiting = (window: number) => Math.ceil((ordersPerMonth * 12 * Math.max(0, window)) / 365 - 1e-9);
  return Math.round(goods * waiting(p.stockDays.value + days - p.supplierDays.value) + courier * waiting(days));
}

// ---- Title and suggestions ----

const score = (j: Judged) => RANK[j.light] * 10 + sum(j.checks.map((c) => RANK[c.light]));
type Try<A> = { text: string; change: Partial<A> };

/** Every suggestion is judged again before it is given: it stays only if it really improves something. */
function suggest<A>(ask: A, now: Judged, judge: (a: A) => Judged, groups: { about: Check["about"]; tries: Try<A>[] }[]): Suggestion<A>[] {
  const out: (Suggestion<A> & { gain: number })[] = [];
  for (const g of groups) {
    const own = now.checks.find((c) => c.about === g.about);
    if (!own || own.light === "green" || own.light === "unknown") continue;
    const tried = g.tries.map((t) => ({ t, j: judge({ ...ask, ...t.change }) })), better = tried.filter((x) => score(x.j) > score(now));
    const hit = better.find((x) => x.j.checks.find((c) => c.about === g.about)?.light === "green") ?? better[0];
    if (hit) out.push({ ...hit.t, light: hit.j.light, gain: score(hit.j) });
  }
  const best = Math.max(score(now), ...out.map((x) => x.gain));
  if (out.length > 1 && !out.some((x) => x.light === "green")) {
    const change = Object.assign({}, ...out.map((x) => x.change)) as Partial<A>, j = judge({ ...ask, ...change });
    if (score(j) > best) out.push({ text: "Tutte queste cose insieme.", change, light: j.light, gain: score(j) });
  }
  return out.map(({ gain: _, ...x }) => x);
}

function titled<A>(j: Judged, suggestions: Suggestion<A>[], instead?: string): Answer<A> {
  const failing = j.checks.filter((c) => c.light === j.light), unknown = j.checks.filter((c) => c.light === "unknown");
  const but = (instead && failing[0]?.about === "cash" ? instead : failing[0]?.but) ?? "";
  const title = j.light === "red" ? `No${but === instead ? "," : ":"} ${but}` : j.light === "green" ? "Sì" : failing.length ? `Sì, ma ${but}`
    : unknown.some((c) => c.about === "money") ? `Non lo so ancora: ${unknown.find((c) => c.about === "money")!.but}` : `Conviene, ma non so ${unknown.map((c) => c.but).join(" e ")}`;
  return { ...j, title, suggestions };
}

// ---- Can I take this customer? ----

export interface CustomerAsk { ordersPerMonth: number; valueCents: number; costCents: number; lines: number; pieces: number; weightKg: number; chargedCents: number; days: number }
const orderOf = (a: CustomerAsk): Order => plainOrder(a);

export function askCustomer(a: CustomerAsk, s: Settings, p: Position): Answer<CustomerAsk> {
  const judge = (x: CustomerAsk): Judged => {
    const r = evaluate(orderOf(x), s, p.returnsPerOrder), n = x.ordersPerMonth, month = Math.round(r.result * n);
    const money: Check = { about: "money", light: r.light, but: r.light === "red" ? `ci perdi ${euro(-month)} al mese` : "ti rende poco",
      text: r.light === "red" ? "Tolti lavoro, corriere e attesa, ogni ordine è in perdita." : `Ti restano ${euro(month)} al mese, tolti lavoro, corriere e attesa.` };
    const times = (cents: number) => Math.round(cents * n);
    return judged([money, hoursCheck(p, (n * r.minutes) / 60 / MONTH), cashCheck(p, advanceFor(p, n, x.costCents, r.courier, x.days))],
      ([["Guadagno sulla merce", times(r.goods)], ["Trasporto che paga lui", times(r.charged)], ["Lavoro di magazzino", -times(r.labour)], ["Corriere", -times(r.courier)], ["Resi, come i tuoi clienti", -times(r.returns)], ["Attesa dei pagamenti", -times(r.money)], ["Resta al mese", month]] as [string, number][]).filter(([, c], i) => c || i === 6));
  };
  const now = judge(a), fix = adviseOrder(orderOf(a), s, p.returnsPerOrder), tries: Try<CustomerAsk>[] = [];
  // Its figures only just reach the next colour; a customer worth taking needs the green one.
  for (let k = 1; fix && k <= 60; k++) tries.push({ text: `Fagli pagare ${euro(a.chargedCents + k * 100)} di trasporto a ordine.`, change: { chargedCents: a.chargedCents + k * 100 } });
  const bigger: Try<CustomerAsk>[] = [];
  for (const [k, part] of [[2, "La metà"], [3, "Un terzo"], [4, "Un quarto"]] as const) if (a.ordersPerMonth / k >= 1) bigger.push({ text: `${part} delle consegne, con la stessa merce in tutto.`,
    change: { ordersPerMonth: Math.round((a.ordersPerMonth / k) * 10) / 10, valueCents: a.valueCents * k, costCents: a.costCents * k, pieces: a.pieces * k, weightKg: a.weightKg * k } });
  const sooner = [90, 60, 45, 30, 15, 0].filter((d) => d < a.days).map((d) => ({ text: d ? `Fatti pagare a ${d} giorni.` : "Fatti pagare alla consegna.", change: { days: d } }));
  const moneyFix = suggest(a, now, judge, [{ about: "money", tries: bigger }, { about: "money", tries }]);
  const suggestions = moneyFix.length ? [...moneyFix, ...suggest(a, now, judge, [{ about: "cash", tries: sooner }])] : suggest(a, now, judge, [{ about: "cash", tries: sooner }, { about: "hours", tries: bigger }]);
  return titled(now, suggestions, suggestions.some((x) => x.change.days !== undefined) ? `non a ${a.days} giorni` : undefined);
}

// ---- Can I hire? ----

export interface HireAsk { grossMonthCents: number; months: number; contributionsPct: number; weekHours: number; startMonths: number }
/** Days worked out of 260, after holidays, leave and some sickness. The same figure TiTech HR uses. */
const PRESENT = 220 / 260;

export function askHire(a: HireAsk, s: Settings, p: Position): Answer<HireAsk> {
  const judge = (x: HireAsk): Judged => {
    const cost = Math.round(yearlyCost(x) / 12), each = p.orders ? p.kept / p.orders : 0, fixed = p.fixed.value;
    const more = p.minutesPerOrder ? (x.weekHours * PRESENT * (1 - s.firm.otherWorkPct / 100) * 60 * MONTH) / p.minutesPerOrder : 0;
    const left = fixed === null ? null : Math.round(p.kept - fixed), after = left === null ? null : left - cost, needed = (cents: number) => (each > 0 ? Math.ceil(cents / each) : Infinity);
    const orders = (n: number) => `${plural(n, "ordine", "ordini")} in più al mese`, alone = needed(cost), can = alone <= more;
    const price = `Costa ${euro(cost)} al mese, tutto compreso.`;
    let money: Check;
    if (after === null || !p.orders) money = { about: "money", light: "unknown", but: p.orders ? "mancano le tue uscite fisse" : "mancano i tuoi ordini", text: `${price} ${can && p.orders ? `Si ripaga con ${orders(alone)} come quelli di adesso. ` : ""}${p.orders ? "Scrivi le uscite fisse e ti dico se oggi te lo puoi permettere." : ""}`.trim() };
    else if (after >= 0) money = { about: "money", light: can && after >= cost / 4 ? "green" : "yellow", but: can ? "resta poco margine" : "non si ripaga da solo",
      text: `${price} Oggi ti restano ${euro(left!)} al mese, dopo ${euro(after)}. ${can ? `Si ripaga da solo con ${orders(alone)}.` : "Con ordini come quelli di adesso il suo lavoro non basta a ripagarlo."}` };
    else if (needed(-after) <= more) money = { about: "money", light: "yellow", but: `servono ${orders(needed(-after))}`, text: `${price} ${left! >= 0 ? `Oggi ti restano ${euro(left!)}` : `Oggi ti mancano già ${euro(-left!)}`} al mese: per andare in pari servono ${orders(needed(-after))}, e una persona ne prepara fino a ${Math.floor(more)}.` };
    else money = { about: "money", light: "red", but: `ti mancano ${euro(-after)} al mese`, text: `${price} ${left! >= 0 ? `Oggi ti restano ${euro(left!)}` : `Oggi ti mancano già ${euro(-left!)}`} al mese, e anche lavorando sempre non si ripaga con ordini come quelli di adesso.` };
    let work: Check;
    if (p.free === null || p.capacity === null) work = { about: "hours", light: "unknown", but: "se ti serve", text: "Scrivi quante ore lavorate in magazzino e ti dico se ti serve davvero." };
    else if (p.free > p.capacity * 0.1) work = { about: "hours", light: "yellow", but: `hai ancora ${hours(p.free)} libere a settimana`, text: `Gli ordini occupano ${hours(p.orderHours)} a settimana sulle ${number(p.capacity)} che hai: prima riempi quelle libere.` };
    else work = { about: "hours", light: "green", but: "", text: p.free < 0 ? `Il magazzino è pieno: mancano già ${hours(-p.free)} a settimana.` : "Il magazzino è pieno: una persona in più serve." };
    return judged([money, work, cashCheck(p, Math.max(0, after === null ? cost : -after) * x.startMonths)], [["Stipendio e mensilità", Math.round((x.grossMonthCents * x.months) / 12)], ["Contributi e TFR", cost - Math.round((x.grossMonthCents * x.months) / 12)], ["Costo al mese", cost]]);
  };
  const now = judge(a), part = [30, 24, 20, 16].filter((h) => h < a.weekHours).map((h) => ({ text: `Un part-time di ${h} ore a settimana.`, change: { weekHours: h, grossMonthCents: Math.round((a.grossMonthCents * h) / a.weekHours) } }));
  return titled(now, suggest(a, now, judge, [{ about: now.checks[0]!.light === "green" ? "cash" : "money", tries: part }]));
}

// ---- Can I give this discount? ----

export interface DiscountAsk { pct: number; morePct: number }

/** `orders` are those of one customer, or of everybody, in the period the position looks at. */
export function askDiscount(a: DiscountAsk, orders: Order[], s: Settings, p: Position): Answer<DiscountAsk> {
  const month = (cents: number) => (p.weeks ? Math.round((cents / p.weeks) * MONTH) : 0), cheaper = (o: Order, pct: number): Order => ({ ...o, lines: o.lines.map((l) => ({ ...l, revenueCents: l.revenueCents * (1 - pct / 100) })) });
  const total = (pct: number) => sum(orders.map((o) => evaluate(cheaper(o, pct), s).result)), sold = orders.filter((o) => !o.isReturn), before = month(total(0));
  const after = (x: DiscountAsk) => month(total(x.pct) * (1 + x.morePct / 100)), breakEven = (pct: number) => { const r = total(pct); return before > 0 && r > 0 ? Math.max(0, Math.ceil((total(0) / r - 1) * 100 - 1e-9)) : null; };
  const minutes = p.weeks ? sum(sold.map((o) => evaluate(o, s).minutes)) / 60 / p.weeks : 0, each = (f: (o: Order) => number) => (sold.length ? sum(sold.map(f)) / sold.length : 0);
  const judge = (x: DiscountAsk): Judged => {
    const then = after(x), even = breakEven(x.pct), revenue = month(sum(orders.map((o) => sum(cheaper(o, x.pct).lines.map((l) => l.revenueCents)))) * (1 + x.morePct / 100));
    const poor = then < (revenue * s.targetPct) / 100, light: Light = then < 0 ? "red" : then >= before && !poor ? "green" : "yellow";
    const money: Check = { about: "money", light, but: then < 0 ? `ci perdi ${euro(-then)} al mese` : then < before ? `guadagni ${euro(before - then)} in meno al mese` : "ti rende poco",
      text: `Adesso ti restano ${euro(before)} al mese, con lo sconto ${euro(then)}.${even === null ? "" : ` Per guadagnare come adesso deve comprarti il ${even}% in più.`}` };
    const extra = x.morePct / 100, days = each((o) => o.daysToPay ?? s.defaultDaysToPay);
    return judged([money, extra > 0 ? hoursCheck(p, minutes * extra) : null, extra > 0 ? cashCheck(p, advanceFor(p, ((sold.length * MONTH) / (p.weeks || 1)) * extra, each((o) => sum(o.lines.map((l) => l.costCents))), each((o) => evaluate(o, s).courier), days)) : null],
      [["Resta adesso", before], ["Resta con lo sconto", then]]);
  };
  const now = judge(a), smaller: Try<DiscountAsk>[] = [], even = breakEven(a.pct);
  for (let pct = Math.ceil(a.pct * 2) / 2 - 0.5; pct > 0; pct -= 0.5) smaller.push({ text: `Fermati al ${percent(pct)}.`, change: { pct } });
  const volume = even !== null && even > a.morePct && even <= 300 ? [{ text: `Fallo solo se compra almeno il ${even}% in più.`, change: { morePct: even } }] : [];
  return titled(now, suggest(a, now, judge, [{ about: "money", tries: volume }, { about: "money", tries: smaller }]));
}

// ---- Can I buy this stock? ----

export interface StockAsk { pieces: number; priceCents: number; usualCents: number; perMonth: number; payDays: number }
const LONG = 6, TOO_LONG = 12;

export function askStock(a: StockAsk, s: Settings, p: Position): Answer<StockAsk> {
  const judge = (x: StockAsk): Judged => {
    const total = Math.round(x.pieces * x.priceCents), months = x.perMonth > 0 ? x.pieces / x.perMonth : Infinity, saving = Math.round(x.pieces * (x.usualCents - x.priceCents));
    // Goods leave little by little, so on average half of them wait the whole time.
    const still = Number.isFinite(months) ? Math.round((total * s.moneyPct * Math.max(0, (months * 365) / 24 - x.payDays)) / 36500) : 0, net = saving - still;
    const lasts = months < 1 ? "meno di un mese" : `circa ${plural(Math.round(months), "mese", "mesi")}`;
    let money: Check = { about: "money", light: "green", but: "", text: `Risparmi ${euro(saving)} e i soldi fermi costano ${euro(still)}: restano ${euro(net)}. Lo vendi in ${lasts}.` };
    if (!Number.isFinite(months)) money = { ...money, light: "red", but: "non ne vendi", text: "Se non ne vendi, resta tutto in magazzino." };
    else if (months > TOO_LONG) money = { ...money, light: "red", but: `ne hai per ${Math.round(months)} mesi` };
    else if (net < 0) money = { ...money, light: "red", but: `ci perdi ${euro(-net)}` };
    else if (months > LONG) money = { ...money, light: "yellow", but: `ne hai per ${Math.round(months)} mesi` };
    else if (net === 0) money = { ...money, light: "yellow", but: "non ci guadagni niente" };
    const cashed = x.perMonth * (Math.max(0, x.payDays - p.daysToPay) / 365) * 12;
    return judged([money, cashCheck(p, Math.round(Math.max(0, x.pieces - cashed) * x.priceCents))], [["Acquisto", total], ["Risparmio sul prezzo", saving], ["Costo dei soldi fermi", -still], ["Vantaggio", net]]);
  };
  const now = judge(a), less: Try<StockAsk>[] = [];
  for (let k = 95; k > 0; k -= 5) { const pieces = Math.floor((a.pieces * k) / 100); if (pieces > 0) less.push({ text: `Comprane ${plural(pieces, "pezzo", "pezzi")}.`, change: { pieces } }); }
  const later = [30, 60, 90, 120].filter((d) => d > a.payDays).map((d) => ({ text: `Chiedi di pagare a ${d} giorni.`, change: { payDays: d } }));
  const failing = now.checks.find((c) => c.light !== "green")?.about ?? "money";
  return titled(now, suggest(a, now, judge, [{ about: failing, tries: less }, { about: "cash", tries: later }]));
}

// ---- How much to trust it ----

/** What the answer rests on that nobody measured. Said every time: an estimate must not look like a fact. */
export function caveats(p: Position, s: Settings, hourFromHr: boolean): string[] {
  const out: string[] = [];
  if (p.weeks < 4) out.push(p.weeks ? `Ci sono solo ${plural(Math.round(p.weeks), "settimana", "settimane")} di ordini.` : "Non ci sono ancora ordini da guardare.");
  if (!p.measured) out.push("I minuti di lavoro sono stimati, non misurati in magazzino.");
  if (!hourFromHr) out.push(`Il costo di un'ora (${euro(s.hourCents)}) è quello scritto in «I tuoi costi».`);
  if (p.lowest && !p.lowest.withBills) out.push("La cassa è quella di oggi: non conosco le fatture in scadenza.");
  if (p.supplierDays.from === "usual" || p.stockDays.from === "usual") out.push(`Conto che paghi i fornitori a ${p.supplierDays.value} giorni e che la merce resti ferma ${p.stockDays.value} giorni.`);
  return out;
}
