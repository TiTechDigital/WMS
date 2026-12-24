/** Where the company stands today: free hours, free money, what a month usually leaves. Pure functions, like the engine. */
import { evaluate, type Order, type Settings } from "./engine.ts";
import { periodOf } from "./scenarios.ts";

/** Weeks in a month. */
export const MONTH = 52 / 12;
const DAY = 86_400_000, WEEKS = 12, LOST_AFTER = 90, SLOW = 28, STILL_AT_MOST = 90;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export interface Due { due: string; cents: number }
/** What the ERP knows about money. */
export interface Money {
  cashCents: number;
  receivable: Due[];
  payable: Due[];
  /** How many days after the due date customers really pay. */
  lateDays: number;
  /** What usually leaves the bank in a month besides suppliers. */
  outgoingsCents: number | null;
  supplierDays: number | null;
  stockCents: number | null;
}
/** What arrives from the other programs, when they are connected. */
export interface Facts { weekHours: number | null; money: Money | null }
export const NO_FACTS: Facts = { weekHours: null, money: null };

export type Source = "typed" | "erp" | "hr" | "usual" | "unknown";
export interface Known<T = number | null> { value: T; from: Source }

export interface Position {
  cash: Known; fixed: Known; weekHours: Known; supplierDays: Known<number>; stockDays: Known<number>;
  /** The lowest the money gets before new sales start to be paid, and the day it happens. Null when the cash is not known. */
  lowest: { cents: number; day: string; withBills: boolean } | null;
  creditCents: number;
  /** Weeks of orders behind these figures. */
  weeks: number;
  measured: boolean;
  /** Hours the orders take in an average week, those there are for them, and the difference. */
  orderHours: number;
  capacity: number | null;
  free: number | null;
  /** Hours the orders took in each whole week. */
  perWeek: number[];
  /** An average month: orders, what they leave before wages, and minutes for each. */
  orders: number;
  kept: number;
  minutesPerOrder: number;
  returnsPerOrder: number;
  daysToPay: number;
}

/** Bills already open, taken on the day they will probably be paid. New sales are left out, so it only looks as far ahead as customers take to pay. */
export function lowestPoint(m: Pick<Money, "receivable" | "payable" | "lateDays">, cashCents: number, fixedMonthCents: number, today: string, horizon: number): { cents: number; day: string } {
  const moves = new Array<number>(horizon + 1).fill(0);
  const put = (day: number, cents: number) => { if (day <= horizon) moves[Math.max(0, day)]! += cents; };
  for (const r of m.receivable) {
    const overdue = days(r.due, today);
    if (overdue > LOST_AFTER && r.cents > 0) continue; // nobody should count on this money
    const expected = Math.round(m.lateDays) - overdue;
    put(expected < 0 ? SLOW : expected, r.cents);
  }
  for (const p of m.payable) put(-days(p.due, today), -p.cents);
  let cash = cashCents, low = { cents: cashCents, day: today };
  moves.forEach((c, d) => {
    cash += c - (d ? (fixedMonthCents * 12) / 365 : 0);
    if (cash < low.cents) low = { cents: Math.round(cash), day: new Date(Date.parse(today) + d * DAY).toISOString().slice(0, 10) };
  });
  return low;
}

export function position(all: Order[], s: Settings, facts: Facts, today: string): Position {
  const f = s.firm, money = facts.money;
  const dated = all.filter((o) => o.date && o.date <= today), first = dated.reduce((a, o) => (o.date < a ? o.date : a), today);
  const start = new Date(Date.parse(today) - WEEKS * 7 * DAY + DAY).toISOString().slice(0, 10);
  const recent = dated.filter((o) => o.date >= start), sold = recent.filter((o) => !o.isReturn);
  const from = first > start ? first : start, weeks = sold.length ? clamp((days(from, today) + 1) / 7, 1, WEEKS) : 0;
  const results = sold.map((o) => evaluate(o, s)), back = recent.filter((o) => o.isReturn).map((o) => evaluate(o, s));
  const monthly = (cents: number) => (weeks ? (cents / weeks) * MONTH : 0);

  const perWeek = new Map<string, number>();
  results.forEach((r, i) => { const w = periodOf(sold[i]!.date, "week"); if (w >= from && days(w, today) >= 6) perWeek.set(w, (perWeek.get(w) ?? 0) + r.minutes / 60); });
  const orderHours = weeks ? sum(results.map((r) => r.minutes)) / 60 / weeks : 0;
  const pick = (typed: number | null, other: number | null | undefined, from: Source): Known => (typed !== null ? { value: typed, from: "typed" } : other != null ? { value: other, from } : { value: null, from: "unknown" });
  const weekHours = pick(f.weekHours, facts.weekHours, "hr"), cash = pick(f.cashCents, money?.cashCents, "erp"), fixed = pick(f.fixedMonthCents, money?.outgoingsCents, "erp");
  const capacity = weekHours.value === null ? null : weekHours.value * (1 - f.otherWorkPct / 100);

  const goodsADay = weeks ? sum(sold.flatMap((o) => o.lines.map((l) => l.costCents))) / (weeks * 7) : 0;
  // Goods nobody has bought for years make the average longer, but they say nothing about what a new customer will order.
  const measuredStock = money?.stockCents != null && goodsADay > 0 ? clamp(Math.round(money.stockCents / goodsADay), 0, STILL_AT_MOST) : null;
  const usual = (k: Known, v: number): Known<number> => (k.value === null ? { value: v, from: "usual" } : { value: k.value, from: k.from });
  const daysToPay = sold.length ? sum(sold.map((o) => o.daysToPay ?? s.defaultDaysToPay)) / sold.length : s.defaultDaysToPay;
  const lowest = cash.value === null ? null : money
    ? { ...lowestPoint(money, cash.value, fixed.value ?? 0, today, clamp(Math.round(daysToPay), 14, 56)), withBills: true }
    : { cents: cash.value, day: today, withBills: false };

  return {
    cash, fixed, weekHours, lowest, creditCents: f.creditCents, weeks, orderHours, capacity,
    supplierDays: usual(pick(f.supplierDays, money?.supplierDays, "erp"), 30), stockDays: usual(pick(f.stockDays, measuredStock, "erp"), 20),
    measured: sold.length > 0 && sold.filter((o) => o.pickMinutes != null).length * 2 >= sold.length,
    free: capacity === null || !weeks ? null : capacity - orderHours, perWeek: [...perWeek.values()],
    orders: monthly(sold.length), kept: monthly(sum(results.map((r) => r.goods + r.charged - r.courier - r.money)) + sum(back.map((r) => r.result))),
    minutesPerOrder: sold.length ? sum(results.map((r) => r.minutes)) / sold.length : 0,
    returnsPerOrder: sold.length ? -sum(back.map((r) => r.result)) / sold.length : 0,
    daysToPay,
  };
}
