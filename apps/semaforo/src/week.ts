/** The Monday message: last week in five lines, for the owner. */
import { customerAdvice, euro, plural } from "./advice.ts";
import { customers, evaluate, groupByCustomer, returnsPerOrder, type Settings } from "./engine.ts";
import { prepare, type ErpOrder } from "./prepare.ts";

export interface WeekSummary { from: string; to: string; subject: string; lines: string[]; customers: { name: string; text: string }[] }

const DAY = 86_400_000, iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Monday and Sunday of the last complete week before `today`. */
export function lastWeek(today: string): { from: string; to: string } {
  const t = Date.parse(today), monday = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  return { from: iso(monday - 7 * DAY), to: iso(monday - DAY) };
}

/** `orders` is the last year. Null when there is nothing to say yet. */
export function weekSummary(orders: ErpOrder[], s: Settings, today: string, avoidedCents: number): WeekSummary | null {
  const { from, to } = lastWeek(today), before = iso(Date.parse(from) - 7 * DAY), ready = prepare(orders, today).orders, groups = groupByCustomer(ready);
  if (!ready.length) return null;
  const extra = new Map([...groups].map(([c, list]) => [c, returnsPerOrder(list, s)]));
  const judged = (a: string, b: string) => ready.filter((o) => !o.isReturn && o.date >= a && o.date <= b).map((o) => ({ customer: o.customer, r: evaluate(o, s, extra.get(o.customer)) }));
  const week = judged(from, to), red = week.filter((x) => x.r.light === "red"), lost = -red.reduce((a, x) => a + x.r.result, 0), net = week.reduce((a, x) => a + x.r.result, 0);
  const redBefore = judged(before, iso(Date.parse(from) - DAY)).filter((x) => x.r.light === "red").length;
  const lines: string[] = [];
  if (!week.length) lines.push("La settimana scorsa non è partita nessuna consegna.");
  else {
    lines.push(red.length ? `La settimana scorsa ${plural(red.length, "ordine", "ordini")} su ${week.length} in perdita: ti sono costati ${euro(lost)}.` : `La settimana scorsa nessun ordine in perdita su ${week.length}.`);
    lines.push(net >= 0 ? `In tutto, tolti i costi, sono rimasti ${euro(net)}.` : `In tutto, tolti i costi, mancano ${euro(-net)}.`);
    if (redBefore !== red.length) lines.push(`La settimana prima gli ordini in perdita erano ${redBefore}.`);
  }
  if (avoidedCents > 0) lines.push(`Questo mese gli ordini corretti prima della conferma hanno evitato ${euro(avoidedCents)} di perdite.`);
  // Only customers who lost money last week, with the advice drawn from their whole year.
  const cost = new Map<string, number>();
  for (const x of red) cost.set(x.customer, (cost.get(x.customer) ?? 0) - x.r.result);
  const worst = [...cost].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => groups.get(c)!);
  return {
    from, to, lines, subject: red.length ? `Semaforo: ${plural(red.length, "ordine", "ordini")} in perdita la settimana scorsa` : "Semaforo: la settimana scorsa",
    customers: worst.map((list) => { const c = customers(list, s)[0]!, a = customerAdvice(c, list, s); return { name: c.customer, text: a.kind === "none" ? "Nell'anno rende: è stato un caso isolato." : a.text }; }),
  };
}
