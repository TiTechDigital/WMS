import { describe, expect, it } from "vitest";
import { adviseOrder, courierCost, customers, DEFAULTS, evaluate, returnsPerOrder, summarise, totals, type Order, type Settings } from "../src/engine.ts";
import { consolidate, hourlyCost, periodOf, smallOrderFee } from "../src/scenarios.ts";

const s: Settings = { ...DEFAULTS, hourCents: 2400, minutesPerOrder: 10, minutesPerLine: 5, minutesPerPiece: 0, courierCents: 1400, returnCents: 1500, moneyPct: 10, defaultDaysToPay: 36.5, targetPct: 5 };
const order = (revenue: number, cost: number, extra: Partial<Order> = {}): Order =>
  ({ id: "1", customer: "Rossi", date: "2026-12-01", lines: [{ item: "A", qty: 1, revenueCents: revenue, costCents: cost }], ...extra });

describe("one order", () => {
  it("counts goods, work, courier and late payment, and the parts add up", () => {
    // 100 € sold, 70 € cost: 30 goods, 15 min at 24 €/h = 6, courier 14, 10% a year for 36.5 days = 1
    const r = evaluate(order(10000, 7000), s);
    expect(r).toMatchObject({ goods: 3000, labour: 600, courier: 1400, money: 100, returns: 0, result: 900, light: "green" });
    expect(r.goods + r.charged - r.labour - r.courier - r.returns - r.money).toBe(r.result);
  });
  it("is red below zero, yellow under the target, green from the target on", () => {
    expect(evaluate(order(8000, 6000), s)).toMatchObject({ result: -80, light: "red" });
    expect(evaluate(order(8000, 5920), s)).toMatchObject({ result: 0, light: "yellow" });
    expect(evaluate(order(8000, 5520), s)).toMatchObject({ result: 400, light: "green" });
    expect(evaluate(order(8000, 5521), s).light).toBe("yellow");
  });
  it("prefers measured picking time and real courier cost over the estimates", () => {
    const r = evaluate(order(10000, 7000, { pickMinutes: 20, courierCents: 500 }), s);
    expect(r).toMatchObject({ labour: 1200, courier: 500, labourMeasured: true, courierMeasured: true });
  });
  it("treats a measured zero as a measurement, not as missing", () => {
    expect(evaluate(order(10000, 7000, { courierCents: 0 }), s).courier).toBe(0);
  });
  it("adds the transport the customer paid", () => {
    expect(evaluate(order(8000, 6000, { chargedCents: 500 }), s).result).toBe(-80 + 500 - 5);
  });
  it("handles a free order without dividing by zero", () => {
    const r = evaluate(order(0, 1000), s);
    expect(r.pct).toBe(0);
    expect(r.light).toBe("red");
  });
  it("a return gives back the margin and costs the price of a return", () => {
    const back = evaluate(order(-5000, -3000, { isReturn: true }), s);
    expect(back).toMatchObject({ goods: -2000, returns: 1500, result: -3500, revenue: -5000 });
  });
});

describe("courier", () => {
  const t: Settings = { ...s, tariffs: [{ upToKg: 30, cents: 1200 }, { upToKg: 5, cents: 700 }] };
  it("picks the band by weight, whatever order the bands are written in", () => {
    expect([3, 5, 5.1, 30].map((kg) => courierCost("x", kg, t))).toEqual([700, 700, 1200, 1200]);
  });
  it("splits a load heavier than the last band", () => expect(courierCost("x", 61, t)).toBe(3600));
  it("falls back to the flat cost when the weight is unknown", () => {
    expect(courierCost("x", null, t)).toBe(1400);
    expect(courierCost("x", 0, t)).toBe(1400);
  });
  it("uses the customer's own cost, including zero for those who collect", () => {
    expect(courierCost("Bianchi", 20, { ...t, courierByCustomer: { Bianchi: 0 } })).toBe(0);
  });
  it("is not confused by a customer named like a built-in property", () => {
    expect(courierCost("constructor", null, s)).toBe(1400);
  });
});

describe("advice", () => {
  it("says nothing for a green order", () => expect(adviseOrder(order(10000, 7000), s)).toBeNull());
  it("every suggestion for a red order really stops the loss, and a smaller one does not", () => {
    const o = order(8000, 6000), a = adviseOrder(o, s)!;
    const scaled = (v: number) => evaluate(order(v, (6000 / 8000) * v), s).result;
    expect(scaled(a.amount!)).toBeGreaterThanOrEqual(0);
    expect(scaled(a.amount! - 1000)).toBeLessThan(0);
    expect(evaluate({ ...o, chargedCents: a.surcharge }, s).result).toBeGreaterThanOrEqual(0);
    expect(evaluate({ ...o, chargedCents: a.surcharge - 50 }, s).result).toBeLessThan(0);
    expect(evaluate(order(8000 * (1 + a.pricePct / 100), 6000), s).result).toBeGreaterThanOrEqual(0);
  });
  it("for a yellow order it aims at green", () => {
    const o = order(8000, 5700), a = adviseOrder(o, s)!;
    expect(evaluate(o, s).light).toBe("yellow");
    expect(evaluate({ ...o, chargedCents: a.surcharge }, s).light).toBe("green");
  });
  it("admits when no order size is enough because the goods are sold at a loss", () => {
    const a = adviseOrder(order(8000, 8100), s)!;
    expect(a.amount).toBeNull();
    expect(a.pricePct).toBeGreaterThan(1);
  });
});

describe("customers", () => {
  const many = (n: number, revenue: number, cost: number, customer: string) =>
    Array.from({ length: n }, (_, i) => order(revenue, cost, { id: `${customer}${i}`, customer, date: `2026-11-${String((i % 28) + 1).padStart(2, "0")}` }));
  const all = [...many(40, 7000, 5250, "Rossi"), ...many(3, 90000, 70000, "Verdi")];

  it("puts the worst first and adds up to the totals", () => {
    const list = customers(all, s), t = totals(all, s);
    expect(list.map((c) => c.customer)).toEqual(["Rossi", "Verdi"]);
    expect(list[0]!.result).toBeLessThan(0);
    expect(list[0]!.goods).toBeGreaterThan(0);
    for (const k of ["result", "goods", "labour", "courier", "money", "revenue", "returnsCost"] as const) expect(list.reduce((a, c) => a + c[k], 0)).toBe(t[k]);
    expect(t.lights).toEqual({ red: 40, yellow: 0, green: 3 });
  });
  it("the minimum order is the first size that does not lose money", () => {
    const m = summarise("Rossi", many(40, 7000, 5250, "Rossi"), s).minimum!;
    expect(evaluate(order(m, m * 0.75), s).result).toBeGreaterThanOrEqual(0);
    expect(evaluate(order(m - 1000, (m - 1000) * 0.75), s).result).toBeLessThan(0);
  });
  it("a customer with only returns does not break anything", () => {
    const c = summarise("X", [order(-1000, -500, { isReturn: true })], s);
    expect(c).toMatchObject({ orders: 0, returns: 1, average: 0, minimum: null, light: "red" });
  });
  it("spreads returns over orders only when there are enough of them", () => {
    const back = order(-100, -50, { isReturn: true });
    expect(returnsPerOrder([...many(4, 100, 50, "a"), back], s)).toBe(0);
    expect(returnsPerOrder([...many(5, 100, 50, "a"), back], s)).toBe(300);
  });
});

describe("what if", () => {
  it("knows weeks and months, across the new year too", () => {
    expect(periodOf("2026-12-22", "week")).toBe("2026-12-21");
    expect(periodOf("2027-01-02", "week")).toBe("2026-12-28");
    expect(periodOf("2026-12-22", "month")).toBe("2026-12");
    expect(periodOf("", "week")).toBe("");
  });
  it("one delivery a week turns a loss into a profit without changing the goods", () => {
    const daily = ["07", "08", "09", "10", "11"].map((d) => order(7000, 5250, { id: d, date: `2026-12-${d}` }));
    const r = consolidate(daily, s, "week");
    expect(r).toMatchObject({ deliveriesBefore: 5, deliveriesAfter: 1 });
    expect(r.before).toBeLessThan(0);
    // 350 € at 25%: 87.50 goods, 15 minutes 6.00, courier 14.00, money 3.50
    expect(r.after).toBe(8750 - 600 - 1400 - 350);
  });
  it("changes nothing for orders that are already apart, or have no date", () => {
    const o = [order(7000, 5000, { date: "" }), order(7000, 5000, { date: "" })];
    const r = consolidate(o, s, "month");
    expect(r.after).toBe(r.before);
    expect(r.deliveriesAfter).toBe(2);
  });
  it("carries the measured pace over to the merged delivery", () => {
    const slow = ["07", "08"].map((d) => order(7000, 5250, { date: `2026-12-${d}`, pickMinutes: 10 })); // twice the estimate
    // merged: one line, 5 minutes estimated, doubled to 10, plus 10 fixed = 20 minutes = 8 €
    expect(consolidate(slow, s, "week").after).toBe(3500 - 800 - 1400 - 140);
  });
  it("a fee on small orders counts who pays it and what is recovered", () => {
    const o = [order(5000, 4000), order(5000, 4000, { customer: "B" }), order(50000, 30000)];
    const r = smallOrderFee(o, s, 12000, 500);
    expect(r).toMatchObject({ orders: 2, customers: 2, gain: 2 * (500 - 5), stillLosing: 2 });
  });
  it("turns a monthly gross into the cost of an hour actually worked", () => {
    // 1,600 x 14 = 22,400; contributions 30% = 6,720; severance 22,400/13.5 - 112 = 1,547.26; over 1,700 hours
    expect(hourlyCost({ grossMonthCents: 160000, months: 14, contributionsPct: 30, hoursPerYear: 1700 })).toBe(1804);
    expect(hourlyCost({ grossMonthCents: 160000, months: 14, contributionsPct: 30, hoursPerYear: 0 })).toBe(0);
  });
});
