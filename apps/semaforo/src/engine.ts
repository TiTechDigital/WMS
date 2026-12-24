/**
 * The calculation. Pure functions, no input or output, used by the page, by the service and by the tests alike.
 * Money is always whole cents; every component is rounded on its own, so the parts shown always add up to the result.
 */

export type Light = "red" | "yellow" | "green";

/** Courier price for parcels up to this weight. */
export interface Tariff { upToKg: number; cents: number }

export interface Settings {
  /** What one hour of warehouse work costs the company. */
  hourCents: number;
  /** Paperwork, packing and labelling, whatever the order holds. */
  minutesPerOrder: number;
  minutesPerLine: number;
  minutesPerPiece: number;
  /** Used when the order has no weight or no tariff covers it. */
  courierCents: number;
  tariffs: Tariff[];
  /** Customers with their own delivery cost: 0 for those who collect. */
  courierByCustomer: Record<string, number>;
  /** Everything one return costs: transport, checking, putting back. */
  returnCents: number;
  /** Yearly cost of money, in percent: what the bank asks for the overdraft. */
  moneyPct: number;
  /** Used for customers with no payment history. */
  defaultDaysToPay: number;
  /** Below this share of the order value the light is yellow. */
  targetPct: number;
  firm: Firm;
}

/** The company itself, for "Posso?". Null: the owner wrote nothing, so the figure of the other programs is used, or it is not known. */
export interface Firm {
  /** Money in the bank and in the till today. */
  cashCents: number | null;
  /** The day `cashCents` was written: it gets old quickly. */
  cashOn: string;
  /** Overdraft the bank still allows. */
  creditCents: number;
  /** Wages, rent, instalments, taxes: whatever leaves every month besides suppliers and couriers. */
  fixedMonthCents: number | null;
  /** Hours the warehouse really works in a week, all people together. */
  weekHours: number | null;
  /** Share of those hours that no order sees: goods in, counting, tidying up. */
  otherWorkPct: number;
  supplierDays: number | null;
  /** How long goods stay in the warehouse before they are sold. */
  stockDays: number | null;
}
export const FIRM: Firm = { cashCents: null, cashOn: "", creditCents: 0, fixedMonthCents: null, weekHours: null, otherWorkPct: 30, supplierDays: null, stockDays: null };

export const DEFAULTS: Settings = {
  hourCents: 2000, minutesPerOrder: 8, minutesPerLine: 1.5, minutesPerPiece: 0.1,
  courierCents: 900, tariffs: [], courierByCustomer: {}, returnCents: 1500,
  moneyPct: 8, defaultDaysToPay: 30, targetPct: 5, firm: FIRM,
};

export interface Line { item: string; qty: number; revenueCents: number; costCents: number }

export interface Order {
  id: string;
  customer: string;
  /** YYYY-MM-DD, or empty when unknown. */
  date: string;
  lines: Line[];
  weightKg?: number | null;
  /** Transport the customer paid for. */
  chargedCents?: number;
  /** Real courier cost, when known. */
  courierCents?: number | null;
  daysToPay?: number | null;
  /** Picking time measured in the warehouse, when known. */
  pickMinutes?: number | null;
  isReturn?: boolean;
}

/** An order boiled down to what the calculation needs. */
interface Shape {
  customer: string; revenue: number; cost: number; lines: number; pieces: number;
  weightKg: number | null; charged: number; courier: number | null; days: number; pickMinutes: number | null;
  /** Average cost of returns this customer adds to every order. */
  returns: number;
}

export interface Outcome {
  revenue: number;
  /** Goods margin: what an ordinary ERP calls the profit. */
  goods: number;
  charged: number;
  labour: number;
  courier: number;
  returns: number;
  money: number;
  result: number;
  /** Result as a percentage of the order value. */
  pct: number;
  light: Light;
  minutes: number;
  labourMeasured: boolean;
  courierMeasured: boolean;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const finite = (n: number, fallback: number) => (Number.isFinite(n) ? n : fallback);

export function estimatedPickMinutes(lines: number, pieces: number, s: Settings): number {
  return lines * s.minutesPerLine + pieces * s.minutesPerPiece;
}

export function courierCost(customer: string, weightKg: number | null, s: Settings): number {
  const own = Object.hasOwn(s.courierByCustomer, customer) ? s.courierByCustomer[customer] : undefined;
  if (own !== undefined) return own;
  const tariffs = [...s.tariffs].sort((a, b) => a.upToKg - b.upToKg);
  const last = tariffs.at(-1);
  if (weightKg === null || weightKg <= 0 || !last) return s.courierCents;
  const hit = tariffs.find((t) => weightKg <= t.upToKg);
  if (hit) return hit.cents;
  // Heavier than the last band: as many parcels of the last band as it takes.
  return Math.ceil(weightKg / last.upToKg) * last.cents;
}

function lightFor(result: number, revenue: number, s: Settings): Light {
  if (result < 0) return "red";
  return result < (revenue * s.targetPct) / 100 ? "yellow" : "green";
}

function compute(o: Shape, s: Settings): Outcome {
  const minutes = s.minutesPerOrder + (o.pickMinutes ?? estimatedPickMinutes(o.lines, o.pieces, s));
  const goods = Math.round(o.revenue - o.cost);
  const labour = Math.round((minutes / 60) * s.hourCents);
  const courier = Math.round(o.courier ?? courierCost(o.customer, o.weightKg, s));
  const money = Math.round(((o.revenue + o.charged) * s.moneyPct * Math.max(0, o.days)) / 36500);
  const returns = Math.round(o.returns);
  const result = goods + o.charged - labour - courier - returns - money;
  return {
    revenue: o.revenue, goods, charged: o.charged, labour, courier, returns, money, result,
    pct: o.revenue > 0 ? (result / o.revenue) * 100 : 0,
    light: lightFor(result, o.revenue, s), minutes,
    labourMeasured: o.pickMinutes !== null, courierMeasured: o.courier !== null,
  };
}

const shapeOf = (o: Order, s: Settings, returns = 0): Shape => ({
  customer: o.customer, revenue: sum(o.lines.map((l) => l.revenueCents)), cost: sum(o.lines.map((l) => l.costCents)),
  lines: o.lines.length, pieces: sum(o.lines.map((l) => l.qty)), weightKg: o.weightKg ?? null,
  charged: o.chargedCents ?? 0, courier: o.courierCents ?? null, days: finite(o.daysToPay ?? s.defaultDaysToPay, s.defaultDaysToPay),
  pickMinutes: o.pickMinutes ?? null, returns,
});

/** An order known only by its totals, as somebody describes it. */
export function plainOrder(o: { customer?: string; valueCents: number; costCents: number; lines: number; pieces: number; weightKg?: number | null; chargedCents?: number; days?: number | null }): Order {
  const n = Math.max(1, Math.round(o.lines)), split = (cents: number, i: number) => Math.floor(cents / n) + (i ? 0 : cents % n);
  return { id: "", customer: o.customer ?? "", date: "", weightKg: o.weightKg || null, chargedCents: o.chargedCents ?? 0, daysToPay: o.days ?? null,
    lines: Array.from({ length: n }, (_, i) => ({ item: String(i), qty: Math.max(n, o.pieces) / n, revenueCents: split(o.valueCents, i), costCents: split(o.costCents, i) })) };
}

/** What one order leaves. A return gives back the goods margin and costs the price of a return. */
export function evaluate(order: Order, s: Settings, returnsPerOrder = 0): Outcome {
  const shape = shapeOf(order, s, returnsPerOrder);
  if (!order.isReturn) return compute(shape, s);
  const goods = Math.round(-Math.abs(shape.revenue) + Math.abs(shape.cost));
  const result = goods - s.returnCents;
  return { revenue: -Math.abs(shape.revenue), goods, charged: 0, labour: 0, courier: 0, returns: s.returnCents, money: 0, result, pct: 0,
    light: "red", minutes: 0, labourMeasured: false, courierMeasured: false };
}

export interface Advice {
  /** Order value from which the light changes, or null when no size is enough. */
  amount: number | null;
  /** Transport to add to this same order. */
  surcharge: number;
  /** Price increase on the same goods, in percent. */
  pricePct: number;
}

/** What to change so the order stops being red (or, when it is yellow, becomes green). Null when it is already green. */
function advise(shape: Shape, s: Settings): Advice | null {
  const now = compute(shape, s);
  if (now.light === "green") return null;
  const wanted: Light[] = now.light === "red" ? ["yellow", "green"] : ["green"];
  const ok = (x: Shape) => wanted.includes(compute(x, s).light);

  let amount: number | null = null;
  if (shape.revenue > 0) {
    const step = 1000;
    const first = Math.ceil((shape.revenue + 1) / step) * step;
    const top = Math.max(shape.revenue * 30, 500_000);
    // The courier price jumps with weight, so sizes are tried one by one rather than solved with a formula.
    for (let value = first; value <= top; value += value < 200_000 ? step : step * 10) {
      const k = value / shape.revenue;
      if (ok({ ...shape, revenue: value, cost: shape.cost * k, pieces: shape.pieces * k,
        weightKg: shape.weightKg === null ? null : shape.weightKg * k, courier: null,
        pickMinutes: shape.pickMinutes })) { amount = value; break; }
    }
  }

  let surcharge = 0;
  for (let c = 50; c <= 1_000_000; c += 50) if (ok({ ...shape, charged: shape.charged + c })) { surcharge = c; break; }

  let pricePct = 0;
  if (shape.revenue > 0) {
    for (let p = 1; p <= 5000; p++) if (ok({ ...shape, revenue: Math.round(shape.revenue * (1 + p / 1000)) })) { pricePct = p / 10; break; }
  }
  return { amount, surcharge, pricePct };
}

export const adviseOrder = (order: Order, s: Settings, returnsPerOrder = 0) => advise(shapeOf(order, s, returnsPerOrder), s);

export interface CustomerSummary {
  customer: string;
  orders: number;
  returns: number;
  revenue: number;
  goods: number;
  charged: number;
  labour: number;
  courier: number;
  returnsCost: number;
  money: number;
  result: number;
  pct: number;
  light: Light;
  average: number;
  redOrders: number;
  daysToPay: number;
  /** Smallest order that does not lose money with this customer's usual mix; null when none is enough. */
  minimum: number | null;
  first: string;
  last: string;
}

/** Orders whose picking time was really measured, next to what the settings would have guessed. Null until there are enough to trust. */
export function measuredPicking(orders: Order[], s: Settings): { orders: number; minutes: number; guessed: number; ratio: number } | null {
  const timed = orders.filter((o) => !o.isReturn && o.pickMinutes != null && o.pickMinutes > 0);
  if (timed.length < 20) return null;
  const minutes = sum(timed.map((o) => o.pickMinutes!)), guessed = sum(timed.map((o) => estimatedPickMinutes(o.lines.length, sum(o.lines.map((l) => l.qty)), s)));
  return guessed > 0 ? { orders: timed.length, minutes: minutes / timed.length, guessed: guessed / timed.length, ratio: minutes / guessed } : null;
}

export function groupByCustomer(orders: Order[]): Map<string, Order[]> {
  const groups = new Map<string, Order[]>();
  for (const o of orders) {
    const g = groups.get(o.customer);
    if (g) g.push(o); else groups.set(o.customer, [o]);
  }
  return groups;
}

/** The smallest order value that breaks even for an average order of this customer. */
function minimumOrder(sold: Order[], returnsCost: number, s: Settings): number | null {
  const shapes = sold.map((o) => shapeOf(o, s)).filter((x) => x.revenue > 0);
  if (!shapes.length) return null;
  const mean = (f: (x: Shape) => number) => sum(shapes.map(f)) / shapes.length;
  const weights = shapes.filter((x) => x.weightKg !== null);
  const picks = shapes.filter((x) => x.pickMinutes !== null);
  const average: Shape = {
    customer: sold[0]!.customer, revenue: mean((x) => x.revenue), cost: mean((x) => x.cost), lines: mean((x) => x.lines), pieces: mean((x) => x.pieces),
    weightKg: weights.length ? sum(weights.map((x) => x.weightKg!)) / weights.length : null,
    charged: Math.round(mean((x) => x.charged)), courier: null, days: mean((x) => x.days),
    pickMinutes: picks.length * 2 >= shapes.length ? sum(picks.map((x) => x.pickMinutes!)) / picks.length : null,
    returns: returnsCost / shapes.length,
  };
  for (let value = 1000; value <= 5_000_000; value += value < 200_000 ? 1000 : 10_000) {
    const k = value / average.revenue;
    const r = compute({ ...average, revenue: value, cost: average.cost * k, pieces: average.pieces * k,
      weightKg: average.weightKg === null ? null : average.weightKg * k }, s);
    if (r.result >= 0) return value;
  }
  return null;
}

export function summarise(customer: string, orders: Order[], s: Settings): CustomerSummary {
  const sold = orders.filter((o) => !o.isReturn);
  const results = orders.map((o) => evaluate(o, s));
  const add = (f: (r: Outcome) => number) => sum(results.map(f));
  const revenue = add((r) => r.revenue), result = add((r) => r.result), returnsCost = add((r) => r.returns);
  const dates = orders.map((o) => o.date).filter(Boolean).sort();
  return {
    customer, orders: sold.length, returns: orders.length - sold.length, revenue, goods: add((r) => r.goods), charged: add((r) => r.charged),
    labour: add((r) => r.labour), courier: add((r) => r.courier), returnsCost, money: add((r) => r.money), result,
    pct: revenue > 0 ? (result / revenue) * 100 : 0, light: lightFor(result, Math.max(0, revenue), s),
    average: sold.length ? Math.round(sum(sold.map((o) => sum(o.lines.map((l) => l.revenueCents)))) / sold.length) : 0,
    redOrders: orders.filter((o, i) => !o.isReturn && results[i]!.light === "red").length,
    daysToPay: sold.length ? Math.round(sum(sold.map((o) => o.daysToPay ?? s.defaultDaysToPay)) / sold.length) : s.defaultDaysToPay,
    minimum: minimumOrder(sold, returnsCost, s), first: dates[0] ?? "", last: dates.at(-1) ?? "",
  };
}

export function customers(orders: Order[], s: Settings): CustomerSummary[] {
  return [...groupByCustomer(orders)].map(([c, list]) => summarise(c, list, s)).sort((a, b) => a.result - b.result);
}

/** What a customer's returns add, on average, to each order. Needs a few orders before it means anything. */
export function returnsPerOrder(orders: Order[], s: Settings): number {
  const sold = orders.filter((o) => !o.isReturn).length;
  return sold >= 5 ? ((orders.length - sold) * s.returnCents) / sold : 0;
}

export interface Totals { orders: number; revenue: number; goods: number; charged: number; labour: number; courier: number; returnsCost: number; money: number; result: number; lights: Record<Light, number>; lost: number }

export function totals(orders: Order[], s: Settings): Totals {
  const t: Totals = { orders: 0, revenue: 0, goods: 0, charged: 0, labour: 0, courier: 0, returnsCost: 0, money: 0, result: 0, lights: { red: 0, yellow: 0, green: 0 }, lost: 0 };
  for (const o of orders) {
    const r = evaluate(o, s);
    t.revenue += r.revenue; t.goods += r.goods; t.charged += r.charged; t.labour += r.labour; t.courier += r.courier;
    t.returnsCost += r.returns; t.money += r.money; t.result += r.result;
    if (o.isReturn) continue;
    t.orders++; t.lights[r.light]++;
    if (r.result < 0) t.lost -= r.result;
  }
  return t;
}
