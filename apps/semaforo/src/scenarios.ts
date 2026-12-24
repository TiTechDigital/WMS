import { courierCost, estimatedPickMinutes, evaluate, groupByCustomer, type Order, type Settings } from "./engine.ts";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Monday of the week the date falls in, or the first of the month. Dates are plain text, so no time zone is involved. */
export function periodOf(date: string, every: "week" | "month"): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  if (every === "month") return date.slice(0, 7);
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export interface Scenario { deliveriesBefore: number; deliveriesAfter: number; before: number; after: number }

/**
 * The same goods, delivered together once a week or once a month. Lines of the same item are picked once.
 * Measured times and real courier costs only exist for the past, so the new deliveries are estimated and then
 * corrected by how far the estimates were from the measurements for this same customer.
 */
export function consolidate(orders: Order[], s: Settings, every: "week" | "month"): Scenario {
  const sold = orders.filter((o) => !o.isReturn);
  const returns = sum(orders.filter((o) => o.isReturn).map((o) => evaluate(o, s).result));
  const before = sum(sold.map((o) => evaluate(o, s).result)) + returns;
  let after = returns, deliveries = 0;

  for (const list of groupByCustomer(sold).values()) {
    const pieces = (o: Order) => sum(o.lines.map((l) => l.qty));
    const timed = list.filter((o) => o.pickMinutes != null);
    const guess = sum(timed.map((o) => estimatedPickMinutes(o.lines.length, pieces(o), s)));
    const pickFactor = guess > 0 ? sum(timed.map((o) => o.pickMinutes!)) / guess : null;
    const billed = list.filter((o) => o.courierCents != null);
    const billedGuess = sum(billed.map((o) => courierCost(o.customer, o.weightKg ?? null, s)));
    const courierFactor = billedGuess > 0 ? sum(billed.map((o) => o.courierCents!)) / billedGuess : null;

    const groups = new Map<string, Order[]>();
    list.forEach((o, i) => {
      const key = periodOf(o.date, every) || `undated-${i}`; // an order without a date cannot be merged with anything
      const g = groups.get(key);
      if (g) g.push(o); else groups.set(key, [o]);
    });
    for (const g of groups.values()) {
      deliveries++;
      if (g.length === 1) { after += evaluate(g[0]!, s).result; continue; }
      const lines = new Map<string, { item: string; qty: number; revenueCents: number; costCents: number }>();
      for (const l of g.flatMap((o) => o.lines)) {
        const x = lines.get(l.item);
        if (x) { x.qty += l.qty; x.revenueCents += l.revenueCents; x.costCents += l.costCents; } else lines.set(l.item, { ...l });
      }
      const merged = [...lines.values()];
      const weightKg = g.every((o) => o.weightKg != null) ? sum(g.map((o) => o.weightKg!)) : null;
      const revenue = sum(merged.map((l) => l.revenueCents));
      const days = sum(g.map((o) => (o.daysToPay ?? s.defaultDaysToPay) * sum(o.lines.map((l) => l.revenueCents)))) / (revenue || 1);
      after += evaluate({
        id: "", customer: g[0]!.customer, date: "", lines: merged, weightKg, daysToPay: revenue ? days : null,
        chargedCents: Math.round(sum(g.map((o) => o.chargedCents ?? 0)) / g.length),
        pickMinutes: pickFactor === null ? null : estimatedPickMinutes(merged.length, sum(merged.map((l) => l.qty)), s) * pickFactor,
        courierCents: courierFactor === null ? null : Math.round(courierCost(g[0]!.customer, weightKg, s) * courierFactor),
      }, s).result;
    }
  }
  return { deliveriesBefore: sold.length, deliveriesAfter: deliveries, before, after };
}

export interface MinimumScenario { orders: number; customers: number; gain: number; stillLosing: number }

/** Every order below `minCents` pays `feeCents` of transport. Assumes customers keep ordering as they do now. */
export function smallOrderFee(orders: Order[], s: Settings, minCents: number, feeCents: number): MinimumScenario {
  const touched = orders.filter((o) => !o.isReturn && sum(o.lines.map((l) => l.revenueCents)) < minCents);
  let gain = 0, stillLosing = 0;
  for (const o of touched) {
    const after = evaluate({ ...o, chargedCents: (o.chargedCents ?? 0) + feeCents }, s).result;
    gain += after - evaluate(o, s).result;
    if (after < 0) stillLosing++;
  }
  return { orders: touched.length, customers: new Set(touched.map((o) => o.customer)).size, gain, stillLosing };
}

/** What a person costs in a year: pay for every month due, contributions and severance. */
export function yearlyCost(i: { grossMonthCents: number; months: number; contributionsPct: number }): number {
  const year = i.grossMonthCents * i.months;
  return year * (1 + i.contributionsPct / 100) + year / 13.5 - year * 0.005;
}
/** What an hour really costs, over the hours actually worked. */
export const hourlyCost = (i: Parameters<typeof yearlyCost>[0] & { hoursPerYear: number }): number => (i.hoursPerYear > 0 ? Math.round(yearlyCost(i) / i.hoursPerYear) : 0);
