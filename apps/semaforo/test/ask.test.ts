import { describe, expect, it } from "vitest";
import { askCustomer, askDiscount, askHire, askStock, caveats, type CustomerAsk, type HireAsk, type StockAsk } from "../src/ask.ts";
import { DEFAULTS, evaluate, FIRM, plainOrder, type Firm, type Order, type Settings } from "../src/engine.ts";
import { lowestPoint, NO_FACTS, position, type Facts, type Money } from "../src/position.ts";
import { periodOf, yearlyCost } from "../src/scenarios.ts";
import { cleanSettings } from "../src/settings.ts";

const TODAY = "2026-12-24", plain = (t: string) => t.replace(/\u00a0/g, " ");
const back = (n: number) => new Date(Date.parse(TODAY) - n * 86_400_000).toISOString().slice(0, 10);
const settings = (firm: Partial<Firm> = {}, extra: Partial<Settings> = {}): Settings => ({ ...DEFAULTS, hourCents: 2400, minutesPerOrder: 10, minutesPerLine: 5, minutesPerPiece: 0, courierCents: 1000, moneyPct: 0, targetPct: 5, ...extra, firm: { ...FIRM, ...firm } });
/** 84 days, five orders a day of 15 minutes: 8.75 hours a week. Each leaves 100 - 60 goods - 10 courier = 30 before wages. */
const busy = (perDay = 5, days = 84): Order[] => Array.from({ length: perDay * days }, (_, i) => ({ id: `A${i}`, customer: i % 2 ? "Rossi" : "Bianchi", date: back(i % days), daysToPay: 30, lines: [{ item: "A", qty: 1, revenueCents: 10000, costCents: 6000 }] }));
const money = (x: Partial<Money> = {}): Money => ({ cashCents: 1_000_000, receivable: [], payable: [], lateDays: 0, outgoingsCents: null, supplierDays: null, stockCents: null, ...x });
const rich = { cashCents: 10_000_000, weekHours: 100, fixedMonthCents: 200_000 };
const at = (firm: Partial<Firm>, orders = busy(), facts: Facts = NO_FACTS, extra: Partial<Settings> = {}) => { const s = settings(firm, extra); return { s, p: position(orders, s, facts, TODAY) }; };

describe("where the company stands", () => {
  it("counts the hours orders take and what is left", () => {
    const { p } = at({ weekHours: 20, otherWorkPct: 25 });
    expect(p.weeks).toBe(12);
    expect(p.orderHours).toBeCloseTo(8.75, 5);
    expect(p.capacity).toBe(15);
    expect(p.free).toBeCloseTo(6.25, 5);
    expect(p.orders).toBeCloseTo(35 * 52 / 12, 5);
    expect(p.kept / p.orders).toBeCloseTo(3000, 5);
  });
  it("does not spread three weeks of orders over twelve", () => {
    const { p } = at({}, busy(5, 21));
    expect(p.weeks).toBe(3);
    expect(p.orderHours).toBeCloseTo(8.75, 5);
  });
  it("prefers what the owner wrote, then the other programs, then says it does not know", () => {
    const facts: Facts = { weekHours: 50, money: money({ outgoingsCents: 700_000, supplierDays: 55 }) };
    const a = at({}, busy(), facts).p, b = at({ weekHours: 60, cashCents: 5, supplierDays: 10 }, busy(), facts).p, c = at({}).p;
    expect([a.weekHours, a.cash, a.fixed, a.supplierDays]).toEqual([{ value: 50, from: "hr" }, { value: 1_000_000, from: "erp" }, { value: 700_000, from: "erp" }, { value: 55, from: "erp" }]);
    expect([b.weekHours, b.cash, b.supplierDays]).toEqual([{ value: 60, from: "typed" }, { value: 5, from: "typed" }, { value: 10, from: "typed" }]);
    expect([c.weekHours.from, c.cash.from, c.lowest, c.free, c.supplierDays.from]).toEqual(["unknown", "unknown", null, null, "usual"]);
  });
  it("measures how long goods stay still from the value in stock", () => {
    // 5 orders a day at 60 of cost: 300 a day; 9.000 in stock is 30 days
    expect(at({}, busy(), { weekHours: null, money: money({ stockCents: 900_000 }) }).p.stockDays).toEqual({ value: 30, from: "erp" });
    // a warehouse full of old goods does not make a new customer wait for years
    expect(at({}, busy(), { weekHours: null, money: money({ stockCents: 90_000_000 }) }).p.stockDays.value).toBe(90);
  });
  it("works with no orders at all", () => {
    const { s, p } = at({ weekHours: 40, cashCents: 100 }, []);
    expect(p).toMatchObject({ weeks: 0, orders: 0, kept: 0, free: null });
    for (const a of [askHire(HIRE, s, p), askCustomer(GOOD, s, p), askDiscount({ pct: 5, morePct: 10 }, [], s, p), askStock(STOCK, s, p)]) {
      expect(a.light).not.toBe("green");
      expect(JSON.stringify(a)).not.toMatch(/NaN|Infinity|∞|undefined/);
    }
  });
});

describe("the lowest point of the cash", () => {
  const low = (x: Partial<Money>, fixed = 0, horizon = 30) => lowestPoint(money(x), 1_000_000, fixed, TODAY, horizon);
  it("falls when a bill comes before the money of a customer", () => {
    expect(low({ receivable: [{ due: back(-20), cents: 500_000 }], payable: [{ due: back(-10), cents: 800_000 }] })).toEqual({ cents: 200_000, day: back(-10) });
  });
  it("expects customers as late as they usually are", () => {
    const x = { receivable: [{ due: back(-5), cents: 500_000 }], payable: [{ due: back(-10), cents: 800_000 }] };
    expect(low(x).cents).toBe(700_000);
    expect(low({ ...x, lateDays: 12 }).cents).toBe(200_000);
  });
  it("does not count on money more than ninety days late, and pays at once the bills already due", () => {
    expect(low({ receivable: [{ due: back(91), cents: 900_000 }], payable: [{ due: back(3), cents: 400_000 }] })).toEqual({ cents: 600_000, day: TODAY });
  });
  it("leaves out what comes after the period, and takes wages and rent day by day", () => {
    expect(low({ payable: [{ due: back(-31), cents: 900_000 }] }).cents).toBe(1_000_000);
    expect(low({}, 365_000 / 12 * 10).cents).toBeCloseTo(1_000_000 - 30 * 10_000, -1);
  });
});

const GOOD: CustomerAsk = { ordersPerMonth: 52, valueCents: 10000, costCents: 6000, lines: 1, pieces: 1, weightKg: 0, chargedCents: 0, days: 30 };
describe("may I take this customer?", () => {
  it("says yes with the right figures", () => {
    const { s, p } = at(rich), a = askCustomer(GOOD, s, p);
    // 40 goods - 6 work - 10 courier = 24 each; 52 a month is 3 hours a week
    expect(a).toMatchObject({ light: "green", title: "Sì", suggestions: [] });
    expect(a.lines.at(-1)).toEqual(["Resta al mese", 24 * 100 * 52]);
    expect(plain(a.checks[1]!.text)).toBe("Servono 3 ore di magazzino a settimana e ne hai libere 61.");
    // goods wait 20 + 30 - 30 = 20 days: 35 orders of 60; courier 30 days: 52 orders of 10
    expect(plain(a.checks[2]!.text)).toBe(`Devi anticipare circa ${(35 * 60 + 52 * 10).toLocaleString("it-IT", { useGrouping: "always" } as object)} € e ne hai liberi 100.000 €.`);
  });
  it("the parts add up to the result", () => {
    const { s, p } = at(rich, [...busy(), { id: "R", customer: "Rossi", date: back(3), isReturn: true, lines: [{ item: "A", qty: 1, revenueCents: -10000, costCents: -6000 }] }], NO_FACTS, { moneyPct: 8 });
    const lines = askCustomer({ ...GOOD, chargedCents: 300, ordersPerMonth: 7.3 }, s, p).lines.map(([, c]) => c);
    expect(Math.abs(lines.slice(0, -1).reduce((a, b) => a + b, 0) - lines.at(-1)!)).toBeLessThanOrEqual(3);
  });
  it("not at sixty days, and the shorter term it proposes really turns green", () => {
    const { s, p } = at({ ...rich, cashCents: 1_000_000 }), ask = { ...GOOD, ordersPerMonth: 200, days: 60 }, a = askCustomer(ask, s, p);
    expect(a).toMatchObject({ light: "red", title: "No, non a 60 giorni" });
    const days = a.suggestions.find((x) => x.change.days !== undefined)!;
    expect(days.light).toBe("green");
    expect(askCustomer({ ...ask, ...days.change }, s, p).light).toBe("green");
  });
  it("uses the overdraft only as a warning", () => {
    const { s, p } = at({ ...rich, cashCents: 100_000, creditCents: 900_000 }), a = askCustomer(GOOD, s, p);
    expect(a.light).toBe("yellow");
    expect(plain(a.checks[2]!.text)).toMatch(/1\.000 € sono tuoi, il resto è fido/);
  });
  it("says how many hours are missing", () => {
    const { s, p } = at({ ...rich, weekHours: 14, otherWorkPct: 25 }), a = askCustomer(GOOD, s, p);
    expect(a).toMatchObject({ light: "yellow", title: "Sì, ma ti mancano 1,3 ore a settimana" });
  });
  it("notices when an average week would do and the full ones would not", () => {
    const peaks = [...busy(1), ...busy(14).filter((o) => Math.round(Date.parse(periodOf(o.date, "week")) / 604_800_000) % 3 === 0)];
    const { s, p } = at({ ...rich, weekHours: 26, otherWorkPct: 0 }, peaks), a = askCustomer(GOOD, s, p);
    expect(p.free!).toBeGreaterThan(3);
    expect(a.title).toBe("Sì, ma nelle settimane piene non ci stai");
  });
  it("never says a plain yes about something it does not know", () => {
    const { s, p } = at({}), a = askCustomer(GOOD, s, p);
    expect(a).toMatchObject({ light: "yellow", title: "Conviene, ma non so se hai le ore e se hai i soldi" });
    expect(a.checks.map((c) => c.light)).toEqual(["green", "unknown", "unknown"]);
  });
  it("refuses a customer that loses money, however rich the company is, and its ways out work", () => {
    const { s, p } = at(rich), ask = { ...GOOD, valueCents: 4000, costCents: 3000, ordersPerMonth: 20 }, a = askCustomer(ask, s, p);
    // 10 goods - 6 - 10 = -6 each
    expect(a.light).toBe("red");
    expect(plain(a.title)).toBe("No: ci perdi 120 € al mese");
    expect(a.suggestions.length).toBeGreaterThan(1);
    for (const x of a.suggestions) expect(askCustomer({ ...ask, ...x.change }, s, p).light).toBe(x.light);
    expect(a.suggestions.every((x) => x.light !== "red")).toBe(true);
  });
});

const HIRE: HireAsk = { grossMonthCents: 170_000, months: 14, contributionsPct: 30, weekHours: 40, startMonths: 3 };
describe("may I hire?", () => {
  const cost = Math.round(yearlyCost(HIRE) / 12);
  it("yes, when the warehouse is full and the money is there", () => {
    // 151.67 orders a month leave 30 each: 4.550
    const { s, p } = at({ cashCents: 5_000_000, weekHours: 12, otherWorkPct: 25, fixedMonthCents: 100_000 }), a = askHire(HIRE, s, p);
    expect(a).toMatchObject({ light: "green", title: "Sì" });
    expect(a.lines.at(-1)).toEqual(["Costo al mese", cost]);
    expect(a.lines[0]![1] + a.lines[1]![1]).toBe(cost);
  });
  it("tells how many more orders would pay for it", () => {
    const { s, p } = at({ cashCents: 5_000_000, weekHours: 12, otherWorkPct: 25, fixedMonthCents: 300_000 }), a = askHire(HIRE, s, p);
    const missing = Math.ceil((cost - (Math.round(p.kept) - 300_000)) / 3000);
    expect(a.title).toBe(`Sì, ma servono ${missing} ordini in più al mese`);
    expect(a.light).toBe("yellow");
  });
  it("no, when even working all the time the orders do not pay for it", () => {
    const poor = busy().map((o) => ({ ...o, lines: [{ ...o.lines[0]!, revenueCents: 7200 }] })); // 2 each, before wages
    const { s, p } = at({ cashCents: 5_000_000, weekHours: 12, otherWorkPct: 25, fixedMonthCents: 300_000 }, poor), a = askHire(HIRE, s, p);
    expect(a.light).toBe("red");
    expect(a.checks[0]!.text).toMatch(/non si ripaga/);
  });
  it("points at the hours still free", () => {
    const { s, p } = at({ ...rich, cashCents: 5_000_000 }), a = askHire(HIRE, s, p);
    expect(a.checks[1]).toMatchObject({ light: "yellow", but: "hai ancora 61 ore libere a settimana" });
  });
  it("asks for the monthly outgoings instead of guessing", () => {
    const { s, p } = at({ weekHours: 12 });
    expect(askHire(HIRE, s, p).title).toBe("Non lo so ancora: mancano le tue uscite fisse");
  });
});

describe("may I give this discount?", () => {
  const mine = busy().filter((o) => o.customer === "Rossi");
  it("shows what it costs and how much more must be sold", () => {
    const { s, p } = at(rich), a = askDiscount({ pct: 5, morePct: 0 }, mine, s, p);
    // 24 each becomes 19: 24 / 19 = 26,3% more
    expect(a.light).toBe("yellow");
    expect(a.checks).toHaveLength(1);
    expect(plain(a.checks[0]!.text)).toContain("deve comprarti il 27% in più");
    expect(a.lines.map(([, c]) => c)).toEqual([Math.round(210 * 2400 / 12 * 52 / 12), Math.round(210 * 1900 / 12 * 52 / 12)]);
    const more = a.suggestions.find((x) => x.change.morePct)!;
    expect(more).toMatchObject({ change: { morePct: 27 }, light: "green" });
    expect(askDiscount({ pct: 5, ...more.change } as { pct: number; morePct: number }, mine, s, p).light).toBe("green");
    expect(askDiscount({ pct: 5, morePct: 26 }, mine, s, p).light).toBe("yellow");
  });
  it("no, when the customer would end up in the red, and says where to stop", () => {
    const { s, p } = at(rich), a = askDiscount({ pct: 30, morePct: 0 }, mine, s, p), stop = a.suggestions.find((x) => x.change.pct)!;
    expect(a.light).toBe("red");
    expect(stop.change.pct).toBe(24);
    expect(askDiscount({ pct: 24, morePct: 0 }, mine, s, p).light).not.toBe("red");
    expect(askDiscount({ pct: 24.5, morePct: 0 }, mine, s, p).light).toBe("red");
  });
});

const STOCK: StockAsk = { pieces: 1000, priceCents: 380, usualCents: 430, perMonth: 250, payDays: 30 };
describe("may I buy this stock?", () => {
  it("weighs the discount against the money standing still", () => {
    const { s, p } = at(rich, busy(), NO_FACTS, { moneyPct: 12 }), a = askStock(STOCK, s, p);
    // 4 months to sell, half of it waits: 60.8 days on average, 30 of them paid by the supplier
    const still = Math.round((380_000 * 12 * ((4 * 365) / 24 - 30)) / 36500);
    expect(a.lines).toEqual([["Acquisto", 380_000], ["Risparmio sul prezzo", 50_000], ["Costo dei soldi fermi", -still], ["Vantaggio", 50_000 - still]]);
    expect(a.light).toBe("green");
  });
  it.each([[1700, "yellow"], [3100, "red"]] as const)("%i pieces are too many, and the quantity it proposes is right", (pieces, light) => {
    const { s, p } = at(rich), ask = { ...STOCK, pieces }, a = askStock(ask, s, p), less = a.suggestions.find((x) => x.change.pieces)!;
    expect(a.light).toBe(light);
    expect(less.light).toBe("green");
    expect(askStock({ ...ask, ...less.change }, s, p).light).toBe("green");
    expect(less.change.pieces! / STOCK.perMonth).toBeGreaterThan(5);
  });
  it("no for something nobody buys, or with no discount", () => {
    const { s, p } = at(rich, busy(), NO_FACTS, { moneyPct: 10 });
    expect(askStock({ ...STOCK, perMonth: 0 }, s, p)).toMatchObject({ light: "red", title: "No: non ne vendi" });
    expect(askStock({ ...STOCK, usualCents: 380 }, s, p).light).toBe("red");
  });
  it("looks at the cash, and longer terms help", () => {
    const { s, p } = at({ ...rich, cashCents: 600_000 }), a = askStock({ ...STOCK }, s, p);
    expect(a.title).toBe("Sì, ma resti con poca cassa");
    expect(a.suggestions.length).toBeGreaterThan(0);
  });
});

it("says what is only an estimate", () => {
  const { s, p } = at({ cashCents: 100 }, busy(5, 14));
  expect(caveats(p, s, false).map(plain)).toEqual(["Ci sono solo 2 settimane di ordini.", "I minuti di lavoro sono stimati, non misurati in magazzino.", "Il costo di un'ora (24 €) è quello scritto in «I tuoi costi».",
    "La cassa è quella di oggi: non conosco le fatture in scadenza.", "Conto che paghi i fornitori a 30 giorni e che la merce resti ferma 20 giorni."]);
});

it("keeps only sensible company figures", () => {
  expect(cleanSettings({}).firm).toEqual(FIRM);
  expect(cleanSettings({ firm: { cashCents: -500.4, cashOn: "2026-12-24", weekHours: -3, otherWorkPct: 300, supplierDays: "x", stockDays: null, hacked: 1 } }).firm).toEqual({ ...FIRM, cashCents: -500, cashOn: "2026-12-24", weekHours: 0, otherWorkPct: 95 });
  expect(cleanSettings({ firm: { cashOn: "2026-12-24" } }).firm.cashOn).toBe("");
});

it("the order described by its totals is the same order", () => {
  const o = plainOrder({ valueCents: 10001, costCents: 7003, lines: 3, pieces: 10 });
  expect(o.lines.reduce((a, l) => a + l.revenueCents, 0)).toBe(10001);
  expect(evaluate(o, settings()).goods).toBe(2998);
});
