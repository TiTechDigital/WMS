/** The try-it box on the website: one order, the same calculation as the product. The page already holds the first answer, so it reads well without this script. */
import { adviseOrder, DEFAULTS, evaluate, type Light, type Order } from "../src/engine.ts";

const TEXT = {
  it: {
    locale: "it-IT", lights: { red: "In perdita", yellow: "Al limite", green: "Conviene" }, empty: "Scrivi quanto vale l'ordine",
    red: (x: string) => `Con questo ordine perdi ${x}`, yellow: (x: string) => `Con questo ordine restano solo ${x}`, green: (x: string) => `Con questo ordine guadagni ${x}`,
    size: (x: string, l: Light) => `Arriva almeno a ${x} di merce per ${l === "red" ? "non perdere" : "guadagnare"}.`, fee: (x: string, first: boolean) => `${first ? "Fai" : "Oppure fai"} pagare ${x} di trasporto.`,
    price: (x: string) => `Aumentare la quantità non basta: serve un prezzo più alto del ${x}%.`,
    rows: ["Guadagno sulla merce", "Trasporto pagato dal cliente", (m: number) => `Lavoro, ${m} minuti`, "Corriere", (d: number) => `Incasso dopo ${d} giorni`, "Resta"],
  },
  en: {
    locale: "en-IE", lights: { red: "Loses money", yellow: "At the limit", green: "Earns money" }, empty: "Type what the order is worth",
    red: (x: string) => `You lose ${x} on this order`, yellow: (x: string) => `Only ${x} is left on this order`, green: (x: string) => `You earn ${x} on this order`,
    size: (x: string, l: Light) => `Reach at least ${x} of goods to ${l === "red" ? "stop losing" : "earn"}.`, fee: (x: string, first: boolean) => `${first ? "Charge" : "Or charge"} ${x} for delivery.`,
    price: (x: string) => `A bigger order is not enough: the price must be ${x}% higher.`,
    rows: ["Margin on the goods", "Delivery paid by the customer", (m: number) => `Labour, ${m} minutes`, "Courier", (d: number) => `Paid after ${d} days`, "What is left"],
  },
} as const;

/** "1.200", "1,200", "90,50" and "90.5": the last mark is the decimal one, unless exactly three digits follow a single kind of mark. */
export function read(text: string): number {
  const t = text.replace(/[^\d.,]/g, ""), last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (last < 0) return Number(t) || 0;
  const marks = new Set(t.replace(/\d/g, "")), thousands = marks.size === 1 && /^\d{1,3}([.,]\d{3})+$/.test(t);
  return Number(thousands ? t.replace(/[.,]/g, "") : `${t.slice(0, last).replace(/[.,]/g, "")}.${t.slice(last + 1)}`) || 0;
}

export function answer(v: Record<"value" | "cost" | "lines" | "pieces" | "courier" | "charged", number>, lang: "it" | "en") {
  const w = TEXT[lang], max = (n: number, top: number) => Math.min(top, Math.max(0, n)), cents = (n: number) => Math.round(max(n, 100_000) * 100);
  const euro = (c: number) => new Intl.NumberFormat(w.locale, { style: "currency", currency: "EUR" }).format((c || 0) / 100).replace("-", "−");
  const whole = (c: number) => new Intl.NumberFormat(w.locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(c / 100);
  const value = cents(v.value), cost = cents(v.cost), lines = Math.max(1, Math.round(max(v.lines, 500))), pieces = Math.max(lines, max(v.pieces, 100_000));
  if (!value) return null;
  const settings = { ...DEFAULTS, courierCents: cents(v.courier) }, part = (total: number, i: number) => Math.floor(total / lines) + (i ? 0 : total % lines);
  const order: Order = { id: "", customer: "", date: "", chargedCents: cents(v.charged), lines: Array.from({ length: lines }, (_, i) => ({ item: "", qty: pieces / lines, revenueCents: part(value, i), costCents: part(cost, i) })) };
  const r = evaluate(order, settings), a = adviseOrder(order, settings), advice: string[] = [];
  if (a?.amount != null) advice.push(w.size(whole(a.amount), r.light));
  if (a && a.surcharge > 0) advice.push(w.fee(euro(a.surcharge), !advice.length));
  if (a && a.amount === null && a.pricePct > 0) advice.push(w.price(new Intl.NumberFormat(w.locale).format(a.pricePct)));
  const [goods, charged, labour, courier, wait, left] = w.rows, row = (label: string, c: number) => ({ label, cents: c, text: (c > 0 ? "+" : "") + euro(c) });
  return { light: r.light, label: w.lights[r.light], title: w[r.light](euro(Math.abs(r.result))), advice,
    rows: [row(goods, r.goods), row(charged, r.charged), row(labour(Math.round(r.minutes)), -r.labour), row(courier, -r.courier), row(wait(settings.defaultDaysToPay), -r.money)].filter((x) => x.cents), left: row(left, r.result) };
}

if (typeof document !== "undefined") for (const box of document.querySelectorAll<HTMLElement>("[data-semaforo]")) {
  const lang = document.documentElement.lang.startsWith("en") ? "en" : "it", form = box.querySelector("form")!, find = (s: string) => box.querySelector<HTMLElement>(s)!;
  const lamp = find("[data-lamp]"), title = find("[data-title]"), advice = find("[data-advice]"), sums = find("[data-sums]");
  const el = (tag: string, text: string, cls = "") => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
  const draw = () => {
    const n = (k: string) => read((form.elements.namedItem(k) as HTMLInputElement).value);
    const r = answer({ value: n("value"), cost: n("cost"), lines: n("lines"), pieces: n("pieces"), courier: n("courier"), charged: n("charged") }, lang);
    lamp.dataset.lamp = r?.light ?? "";
    lamp.setAttribute("aria-label", r?.label ?? "");
    title.textContent = r?.title ?? TEXT[lang].empty;
    advice.replaceChildren(...(r?.advice ?? []).map((t) => el("li", t)));
    sums.replaceChildren(...(r ? [...r.rows.flatMap((x) => [el("dt", x.label), el("dd", x.text)]), el("dt", r.left.label, "sum"), el("dd", r.left.text, "sum")] : []));
  };
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("input", draw);
  draw();
}
