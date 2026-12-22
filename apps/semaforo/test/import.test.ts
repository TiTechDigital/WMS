import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildOrders, decode, fillPaymentDays, findHeader, guessMapping, monthFirst, numberStyle, parseCsv, parseDate, parseNumber, type Cell } from "../src/import.ts";

const load = (csv: string, assumedMarginPct: number | null = null) => {
  const rows = parseCsv(csv), headerRow = findHeader(rows);
  return buildOrders(rows, { headerRow, mapping: guessMapping(rows[headerRow]!), assumedMarginPct });
};

describe("numbers", () => {
  it.each([["1.234,56", 1234.56], ["12,5", 12.5], ["€ 1.200", 1200], ["-3,00", -3], ["3,00-", -3], ["(45,10)", -45.1], ["0", 0], ["1 234,50", 1234.5], ["10 kg", 10]])
  ("reads %s the Italian way", (t, n) => expect(parseNumber(t, "comma")).toBe(n));
  it("reads the English way", () => { expect(parseNumber("1,234.56", "dot")).toBe(1234.56); expect(parseNumber(".5", "dot")).toBe(0.5); });
  it.each(["", "abc", "12a", "1,2,3", null, true])("refuses %s", (t) => expect(parseNumber(t as Cell, "comma")).toBeNull());
  it("decides on the whole column, and Italian when in doubt", () => {
    expect(numberStyle(["1.200", "3,5"])).toBe("comma");
    expect(numberStyle(["1200", "3.5"])).toBe("dot");
    expect(numberStyle(["1.200"])).toBe("comma");
    expect(numberStyle(["1,200.00"])).toBe("dot");
    expect(numberStyle(["0.3333"])).toBe("dot");
  });
});

describe("dates", () => {
  it.each([["22/12/2026", "2026-12-22"], ["1.2.26", "2026-02-01"], ["2026-12-22T10:00:00", "2026-12-22"], ["20261222", "2026-12-22"], ["46378", "2026-12-22"], ["31/02/2026", ""], ["ieri", ""], ["", ""]])
  ("reads %s", (t, d) => expect(parseDate(t)).toBe(d));
  it("reads real Excel dates without moving a day", () => expect(parseDate(new Date("2026-12-22T00:00:00Z"))).toBe("2026-12-22"));
  it("spots American dates only when the column proves it", () => {
    expect(monthFirst(["12/22/2026", "01/02/2026"])).toBe(true);
    expect(monthFirst(["22/12/2026", "01/02/2026"])).toBe(false);
    expect(monthFirst(["01/02/2026"])).toBe(false);
    expect(parseDate("12/22/2026", true)).toBe("2026-12-22");
  });
});

describe("csv", () => {
  it("finds the separator and respects quotes", () => {
    expect(parseCsv('a;b\r\n"x;1";"di ""prova"""\n')).toEqual([["a", "b"], ["x;1", 'di "prova"']]);
    expect(parseCsv('a,b\n"1,5",2')).toEqual([["a", "b"], ["1,5", "2"]]);
    expect(parseCsv('a;b\n"due\nrighe";2')).toEqual([["a", "b"], ["due\nrighe", "2"]]);
  });
  it("reads accents saved in the old Windows way", () => {
    expect(decode(new Uint8Array([0x51, 0x75, 0x61, 0x6e, 0x74, 0x69, 0x74, 0xe0]))).toBe("Quantità");
    expect(decode(new TextEncoder().encode("Quantità"))).toBe("Quantità");
  });
});

describe("columns", () => {
  it("recognises the titles of a typical Italian export", () => {
    const h = ["Num. documento", "Data documento", "Cod. cliente", "Ragione sociale", "Codice articolo", "Descrizione", "Q.tà", "Prezzo unitario", "Sconto %", "Importo riga", "Costo unitario", "Peso kg", "Spese trasporto", "Data incasso", "Tipo doc."];
    const m = guessMapping(h);
    expect(Object.fromEntries(Object.entries(m).map(([k, i]) => [k, h[i!]]))).toEqual({
      order: "Num. documento", date: "Data documento", customer: "Ragione sociale", item: "Codice articolo", qty: "Q.tà", price: "Prezzo unitario", discount: "Sconto %",
      amount: "Importo riga", unitCost: "Costo unitario", weight: "Peso kg", charged: "Spese trasporto", paidOn: "Data incasso", type: "Tipo doc.",
    });
  });
  it("recognises shorter and English titles", () => {
    expect(guessMapping(["Ordine", "Data", "Cliente", "Articolo", "Qta", "Totale", "Costo"])).toEqual({ order: 0, date: 1, customer: 2, item: 3, qty: 4, amount: 5, unitCost: 6 });
    expect(guessMapping(["Order", "Date", "Customer", "Item", "Qty", "Amount", "Total cost"])).toEqual({ order: 0, date: 1, customer: 2, item: 3, qty: 4, amount: 5, cost: 6 });
  });
  it("skips a title and notes above the table", () => {
    expect(findHeader([["Estrazione vendite"], ["dal 01/10/2026"], ["Ordine", "Cliente", "Importo"], ["1", "Rossi", "3"]])).toBe(2);
  });
});

describe("orders", () => {
  it("groups the lines, applies discounts, skips totals and says what it skipped", () => {
    const r = load(`Ordine;Data;Cliente;Articolo;Qta;Prezzo;Sconto;Costo unitario;Spese trasporto;Data incasso
101;01/12/2026;Rossi Srl;VITE;10;2,00;10;1,00;5,00;31/12/2026
101;01/12/2026;Rossi Srl;DADO;4;1,50;;0,50;5,00;31/12/2026
102;02/12/2026;Verdi;VITE;1;2,00;;1,00;;
103;02/12/2026;;VITE;1;2,00;;1,00;;
104;02/12/2026;Verdi;VITE;x;2,00;;1,00;;
Totale;;;;16;;;;;`);
    expect(r.error).toBeNull();
    expect(r.skippedRows).toEqual({ noCustomer: 1, noAmount: 1, totals: 1 });
    expect(r.orders).toHaveLength(2);
    expect(r.orders[0]).toMatchObject({ id: "101", customer: "Rossi Srl", date: "2026-12-01", chargedCents: 500, daysToPay: 30, isReturn: false,
      lines: [{ item: "VITE", qty: 10, revenueCents: 1800, costCents: 1000 }, { item: "DADO", qty: 4, revenueCents: 600, costCents: 200 }] });
    expect(r.orders[1]).toMatchObject({ daysToPay: null, chargedCents: 0 });
  });
  it("keeps two customers with the same order number apart", () => {
    expect(load("Ordine;Cliente;Totale;Costo totale\n1;A;10;5\n1;B;10;5").orders).toHaveLength(2);
  });
  it("without order numbers, one customer in one day is one order", () => {
    expect(load("Data;Cliente;Totale;Costo totale\n01/12/2026;A;10;5\n01/12/2026;A;10;5\n02/12/2026;A;10;5").orders.map((o) => o.lines.length)).toEqual([2, 1]);
  });
  it("never invents a cost: it leaves the order out, or uses the margin it was told", () => {
    const csv = "Ordine;Cliente;Totale;Costo totale\n1;A;100;60\n2;A;100;";
    expect(load(csv)).toMatchObject({ withoutCost: 1, assumedCost: 0 });
    expect(load(csv).orders).toHaveLength(1);
    const assumed = load(csv, 25);
    expect(assumed).toMatchObject({ withoutCost: 0, assumedCost: 1 });
    expect(assumed.orders[1]!.lines[0]!.costCents).toBe(7500);
  });
  it("recognises returns from the sign and from the document type", () => {
    const r = load("Ordine;Cliente;Tipo documento;Qta;Totale;Costo unitario\n1;A;Fattura;2;100;30\n2;A;Nota di credito;1;50;30\n3;A;Fattura;-1;-50;30");
    expect(r.orders.map((o) => o.isReturn)).toEqual([false, true, true]);
    expect(r.orders[2]!.lines[0]!.costCents).toBe(-3000);
  });
  it("explains what is missing", () => {
    expect(load("Ordine;Totale\n1;10").error).toMatch(/cliente/);
    expect(load("Ordine;Cliente;Prezzo\n1;A;10").error).toMatch(/quantità/);
    expect(load("Cliente;Totale\nA;10").error).toMatch(/data/);
  });
  it("uses the customer's own average where the payment date is missing", () => {
    const o = (daysToPay: number | null, customer = "A") => ({ id: "", customer, date: "", lines: [], daysToPay });
    expect(fillPaymentDays([o(60), o(90), o(null), o(null, "B")]).map((x) => x.daysToPay)).toEqual([60, 90, 75, null]);
  });
  it("is not slowed down by a big file", () => {
    const csv = "Ordine;Data;Cliente;Articolo;Qta;Totale;Costo\n" + Array.from({ length: 60_000 }, (_, i) => `${i >> 2};01/12/2026;C${i % 300};A${i % 50};1;10,50;7,20`).join("\n");
    const t = performance.now();
    expect(load(csv).orders.length).toBeGreaterThan(14_000);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
