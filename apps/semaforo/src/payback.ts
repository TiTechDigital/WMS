/** Did Semaforo pay for itself? One row a month, from the first loss avoided until today, newest first. */
export interface Month { month: string; orders: number; cents: number; state: "paid" | "missed" | "open" }

export function payback(avoided: { month: string; orders: number; cents: number }[], priceCents: number, today: string): Month[] {
  const now = today.slice(0, 7), known = new Map(avoided.map((a) => [a.month, a])), out: Month[] = [];
  let month = avoided.map((a) => a.month).sort()[0] ?? now;
  for (let i = 0; month <= now && i < 1200; i++) {
    const a = known.get(month), cents = a?.cents ?? 0;
    out.unshift({ month, orders: a?.orders ?? 0, cents, state: cents >= priceCents ? "paid" : month === now ? "open" : "missed" });
    const [y, m] = month.split("-").map(Number) as [number, number];
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return out.slice(0, 24);
}
