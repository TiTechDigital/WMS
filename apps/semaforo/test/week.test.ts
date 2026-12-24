import { describe, expect, it } from "vitest";
import { payback } from "../src/payback.ts";
import { DEFAULTS, evaluate, measuredPicking } from "../src/engine.ts";
import type { ErpOrder } from "../src/prepare.ts";
import { lastWeek, weekSummary } from "../src/week.ts";

const order = (id: string, date: string, revenue: number, x: Partial<ErpOrder> = {}): ErpOrder => ({ id, customer: "Rossi", date, lines: [{ item: "A", qty: 1, revenueCents: revenue, costCents: Math.round(revenue * 0.75) }], weightKg: null, daysToPay: 30, ...x });

describe("last week", () => {
  it("is always a whole Monday to Sunday", () => {
    for (const d of ["2026-12-21", "2026-12-22", "2026-12-27"]) expect(lastWeek(d)).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(lastWeek("2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });
});
describe("the Monday message", () => {
  const today = "2026-12-21";
  it("says how many orders lost money and how much, exactly", () => {
    const red = order("1", "2026-12-14", 3000), good = order("2", "2026-12-20", 90000, { customer: "Verdi" }), old = order("3", "2026-12-21", 3000);
    const m = weekSummary([red, good, old], DEFAULTS, today, 0)!, loss = Math.round(-evaluate(red, DEFAULTS).result / 100);
    expect(m.lines[0]!.replace(/\u00a0/g, " ")).toBe(`La settimana scorsa 1 ordine su 2 in perdita: ti sono costati ${loss} €.`);
    expect(m.lines.join(" ")).toContain("La settimana prima gli ordini in perdita erano 0.");
    expect(m.customers).toHaveLength(1);
  });
  it("has nothing alarming to say when all is well, or when nothing left", () => {
    expect(weekSummary([order("1", "2026-12-15", 90000)], DEFAULTS, today, 0)!.lines[0]).toBe("La settimana scorsa nessun ordine in perdita su 1.");
    expect(weekSummary([order("1", "2026-10-15", 90000)], DEFAULTS, today, 0)!.lines).toEqual(["La settimana scorsa non è partita nessuna consegna."]);
    expect(weekSummary([], DEFAULTS, today, 0)).toBeNull();
  });
  it("names at most three customers, the most expensive first, and leaves out orders with no cost and returns", () => {
    const list = ["A", "B", "C", "D"].map((c, i) => order(c, "2026-12-16", 4000 - i * 1000, { customer: c }));
    const m = weekSummary([...list, order("x", "2026-12-16", 100, { customer: "X", costMissing: true }), order("r", "2026-12-16", -100, { customer: "R", isReturn: true })], DEFAULTS, today, 1234)!;
    expect(m.customers.map((c) => c.name)).toEqual(["D", "C", "B"]);
    expect(m.lines.at(-1)!.replace(/\u00a0/g, " ")).toContain("evitato 12 € di perdite");
  });
});
describe("measured picking times", () => {
  it("need twenty orders, and applying them makes the guess right", () => {
    const timed = Array.from({ length: 20 }, (_, i) => order(String(i), "2026-12-01", 5000, { pickMinutes: 4 }));
    expect(measuredPicking(timed.slice(1), DEFAULTS)).toBeNull();
    const m = measuredPicking(timed, DEFAULTS)!;
    expect(m.minutes).toBe(4);
    const s = { ...DEFAULTS, minutesPerLine: DEFAULTS.minutesPerLine * m.ratio, minutesPerPiece: DEFAULTS.minutesPerPiece * m.ratio };
    expect(measuredPicking(timed, s)!.ratio).toBeCloseTo(1);
  });
});

describe("did it pay for itself", () => {
  const a = (month: string, cents: number) => ({ month, orders: 1, cents });
  it("has a row for every month from the first loss avoided, newest first", () => {
    expect(payback([a("2026-10", 20000), a("2027-01", 14999)], 15000, "2027-02-03").map((m) => [m.month, m.cents, m.state])).toEqual(
      [["2027-02", 0, "open"], ["2027-01", 14999, "missed"], ["2026-12", 0, "missed"], ["2026-11", 0, "missed"], ["2026-10", 20000, "paid"]]);
  });
  it("this month is already paid as soon as it reaches the price, and never lost before it ends", () => {
    expect(payback([a("2026-12", 15000)], 15000, "2026-12-02")).toEqual([{ month: "2026-12", orders: 1, cents: 15000, state: "paid" }]);
    expect(payback([], 15000, "2026-12-31")).toEqual([{ month: "2026-12", orders: 0, cents: 0, state: "open" }]);
  });
});
