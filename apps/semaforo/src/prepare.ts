import { adviseOrder, evaluate, returnsPerOrder, type Light, type Order, type Outcome, type Settings } from "./engine.ts";
import { orderAdvice, verdict } from "./advice.ts";

/** An order as the ERP sends it: `openSince` marks one still to be paid, `costMissing` one whose goods have no known cost. */
export interface ErpOrder extends Order { openSince?: string | null; costMissing?: boolean }

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** How long this customer really takes to pay. A bill already open for longer than usual counts for the days it has been open. */
export function paymentDays(orders: ErpOrder[], today: string): number | null {
  const paid = orders.filter((o) => !o.isReturn && o.daysToPay != null).map((o) => o.daysToPay!);
  const usual = paid.length ? paid.reduce((a, b) => a + b, 0) / paid.length : null;
  const late = orders.filter((o) => !o.isReturn && o.daysToPay == null && o.openSince).map((o) => daysBetween(o.openSince!, today)).filter((d) => d > (usual ?? Infinity));
  const all = [...paid, ...late];
  return all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null;
}

/** Orders ready for the calculation: without those with no cost, and with the days to be paid filled in. */
export function prepare(orders: ErpOrder[], today: string): { orders: Order[]; withoutCost: number } {
  const groups = new Map<string, ErpOrder[]>();
  for (const o of orders) { const g = groups.get(o.customer); if (g) g.push(o); else groups.set(o.customer, [o]); }
  const usual = new Map([...groups].map(([c, list]) => [c, paymentDays(list, today)]));
  const usable = orders.filter((o) => !o.costMissing);
  return {
    withoutCost: orders.length - usable.length,
    orders: usable.map(({ openSince, costMissing: _, ...o }) => {
      if (o.daysToPay != null) return o;
      const u = usual.get(o.customer) ?? null, open = openSince ? daysBetween(openSince, today) : 0;
      return { ...o, daysToPay: u === null ? null : Math.max(u, open) };
    }),
  };
}

export interface CheckResult { light: Light | "unknown"; title: string; advice: string[]; outcome?: Outcome; result?: number }

/** The answer for an order that is being written. Without `detail` it holds no figure about cost or margin. */
export function checkOrder(order: Order, history: ErpOrder[], s: Settings, today: string, detail: boolean, missing: string[] = []): CheckResult & { result: number } {
  if (missing.length) return { light: "unknown", title: "Non posso dire se conviene", advice: [`Manca il costo di ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` e altri ${missing.length - 3}` : ""}.`], result: 0 };
  const days = order.daysToPay ?? paymentDays(history, today), full = { ...order, daysToPay: days }, extra = returnsPerOrder(history, s);
  const r = evaluate(full, s, extra), plain: Record<Light, string> = { red: "Questo ordine è in perdita", yellow: "Questo ordine è al limite", green: "Questo ordine conviene" };
  return { light: r.light, title: detail ? verdict(r) : plain[r.light], advice: orderAdvice(adviseOrder(full, s, extra), r.light), result: r.result, ...(detail ? { outcome: r } : {}) };
}
