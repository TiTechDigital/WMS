import { describe, expect, it } from "vitest";
import { customerAdvice, euro, euroExact, orderAdvice, percent, plural, together } from "../src/advice.ts";
import { adviseOrder, customers, DEFAULTS, evaluate, summarise, totals, type Order } from "../src/engine.ts";
import { sampleOrders, SAMPLE_TARIFFS } from "../src/sample.ts";
import { cleanSettings } from "../src/settings.ts";

const s = { ...DEFAULTS, hourCents: 2400, minutesPerOrder: 10, minutesPerLine: 5, minutesPerPiece: 0, courierCents: 1400, moneyPct: 0 };
const o = (revenue: number, cost: number, date = "2026-12-01", extra: Partial<Order> = {}): Order => ({ id: date, customer: "Rossi", date, lines: [{ item: "A", qty: 1, revenueCents: revenue, costCents: cost }], ...extra });
const adviceFor = (list: Order[]) => customerAdvice(summarise("Rossi", list, s), list, s);

describe("words", () => {
  it("writes money and counts the Italian way", () => {
    expect([euro(123456), euro(-1200), euro(-10), euroExact(-320), percent(-3.25), plural(1, "ordine", "ordini"), plural(1200, "ordine", "ordini")].map((x) => x.replace(/\u00a0/g, " ")))
      .toEqual(["1.235 €", "−12 €", "0 €", "−3,20 €", "−3,3%", "1 ordine", "1.200 ordini"]);
  });
  it("never tells the person at the phone the cost or the margin", () => {
    const red = o(8000, 6500), t = orderAdvice(adviseOrder(red, s), evaluate(red, s).light).join(" ");
    expect(t).toMatch(/Arriva almeno a .* di merce .* trasporto/);
    expect(t).not.toMatch(/costo|margine/i);
    expect(orderAdvice(null, "green")).toEqual([]);
  });
  it("says when a bigger order does not help", () => {
    const loss = o(8000, 8200);
    expect(orderAdvice(adviseOrder(loss, s), "red").join(" ")).toMatch(/prezzo più alto/);
  });
});

describe("what to do with a customer", () => {
  it("prices first when goods leave below cost", () => expect(adviceFor([o(1000, 1200)]).kind).toBe("price"));
  it("fewer deliveries when that is enough", () => {
    const r = adviceFor(["07", "08", "09", "10"].map((d) => o(6000, 4500, `2026-12-${d}`)));
    expect(r.kind).toBe("weekly");
    expect(r.text).toMatch(/1 invece di 4/);
    expect(r.gain).toBeGreaterThan(0);
  });
  it("a minimum order when deliveries are already far apart", () => expect(adviceFor([o(6000, 4500, "2026-10-01"), o(6000, 4500, "2026-12-01")]).kind).toBe("minimum"));
  it("returns when they are the real cost", () => {
    const back = o(-1000, -800, "2026-12-02", { isReturn: true });
    expect(adviceFor([o(12000, 9000), back, back, back]).kind).toBe("returns");
  });
  it("nothing for a good customer", () => expect(adviceFor([o(50000, 30000)]).kind).toBe("none"));
});

describe("settings from outside", () => {
  it("keeps good values and repairs the rest", () => {
    const c = cleanSettings({ hourCents: 2450.4, moneyPct: 900, minutesPerLine: -2, returnCents: "12", targetPct: NaN, extra: 1, tariffs: [{ upToKg: 30, cents: 1200 }, { upToKg: 5, cents: 700 }, { upToKg: 0, cents: 1 }, null, "x"], courierByCustomer: { Verdi: 0, Neri: -5, Bianchi: "x" } });
    expect(c).toMatchObject({ hourCents: 2450, moneyPct: 50, minutesPerLine: 0, returnCents: DEFAULTS.returnCents, targetPct: DEFAULTS.targetPct });
    expect(c.tariffs.map((t) => t.upToKg)).toEqual([5, 30]);
    expect(c.courierByCustomer).toEqual({ Verdi: 0 });
    expect(c).not.toHaveProperty("extra");
  });
  it.each([null, undefined, "x", 3, []])("survives %s", (x) => expect(cleanSettings(x)).toEqual(DEFAULTS));
});

describe("the example", () => {
  const all = sampleOrders(), t = totals(all, { ...DEFAULTS, tariffs: SAMPLE_TARIFFS });
  it("is always the same, and shows good and bad customers", () => {
    expect(sampleOrders()).toEqual(all);
    const list = customers(all, { ...DEFAULTS, tariffs: SAMPLE_TARIFFS });
    expect(t.result).toBeGreaterThan(0);
    expect(list[0]!.result).toBeLessThan(0);
  });
});

describe("what all the advice together would leave", () => {
  it("promises nothing below one euro", () => { expect(together(0, 1)).toBeNull(); expect(together(99, 3)).toBeNull(); });
  it("speaks of one customer or of many", () => {
    expect(together(12_300, 1)).toBe(`Se funziona con questo cliente, in un periodo come questo restano circa ${euro(12_300)} in più.`);
    expect(together(100, 2)).toContain("tutti questi clienti");
  });
});
