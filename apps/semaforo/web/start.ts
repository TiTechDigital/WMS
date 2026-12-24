import readExcelFile from "read-excel-file/browser";
import { plural } from "../src/advice.ts";
import { buildOrders, decode, FIELD_LABELS, FIELDS, fillPaymentDays, findHeader, guessMapping, parseCsv, type Cell, type Field, type Mapping } from "../src/import.ts";
import { SAMPLE_FIRM, sampleOrders, SAMPLE_TARIFFS } from "../src/sample.ts";
import { orderCheck, readTyped } from "./check.ts";
import { csv, download, h, swap, type Kid } from "./dom.ts";
import { setOrders, setSettings, state } from "./state.ts";

let pending: { name: string; rows: Cell[][]; headerRow: number; mapping: Mapping; margin: string } | null = null;

async function readFile(file: File): Promise<Cell[][]> {
  if (file.size > 60_000_000) throw new Error("Il file supera i 60 MB. Dividilo per periodo e riprova.");
  const bytes = await file.arrayBuffer(), head = new Uint8Array(bytes.slice(0, 4));
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error("Questo è un vecchio file .xls. Aprilo in Excel, scegli Salva con nome e poi .xlsx.");
  if (head[0] === 0x25 && head[1] === 0x50) throw new Error("Questo è un PDF. Serve l'elenco degli ordini in Excel o CSV.");
  if (head[0] !== 0x50 || head[1] !== 0x4b) return parseCsv(decode(bytes));
  let sheets: { data: Cell[][] }[];
  try { sheets = (await readExcelFile(file)) as unknown as { data: Cell[][] }[]; } catch { throw new Error("Non riesco ad aprire questo file Excel. Salvalo di nuovo come .xlsx oppure .csv e riprova."); }
  const score = (rows: Cell[][]) => (rows.length ? Object.keys(guessMapping(rows[findHeader(rows)] ?? [])).length : 0);
  return sheets.map((s) => s.data).sort((a, b) => score(b) - score(a))[0] ?? [];
}

export function openSample(): void {
  setOrders(sampleOrders(), "Dati di esempio", true);
  setSettings({ ...state.settings, tariffs: SAMPLE_TARIFFS, firm: SAMPLE_FIRM }, false);
  location.hash = "riepilogo";
}

const TEMPLATE = csv([["Numero ordine", "Data", "Cliente", "Articolo", "Quantità", "Totale riga", "Costo di un pezzo", "Peso riga kg", "Trasporto pagato dal cliente", "Data incasso"],
  ["1001", "01/12/2026", "Rossi Srl", "Viti 4x40", 10, 62, 4.6, 4, 0, "30/01/2027"], ["1001", "01/12/2026", "Rossi Srl", "Silicone", 6, 28.8, 3.5, 2.4, 0, "30/01/2027"]]);

export function startView(refresh: () => void): Kid {
  const message = h("p", { class: "error", role: "alert" });
  const take = async (file: File | undefined) => {
    if (!file) return;
    swap(message, h("span", { class: "soft" }, `Leggo ${file.name}…`));
    try {
      const rows = await readFile(file);
      if (rows.length < 2) throw new Error("Il file è vuoto: servono i titoli delle colonne e almeno un ordine.");
      const headerRow = findHeader(rows);
      pending = { name: file.name, rows, headerRow, mapping: guessMapping(rows[headerRow]!), margin: "" };
      if (location.hash === "#colonne") refresh(); else location.hash = "colonne";
    } catch (e) { swap(message, e instanceof Error ? e.message : "Non riesco a leggere il file."); }
  };
  const input = h("input", { type: "file", id: "file", accept: ".xlsx,.csv,.txt", onchange: (e: Event) => { const t = e.target as HTMLInputElement; void take(t.files?.[0]); t.value = ""; } });
  const drop = h("div", { class: "drop", ondragover: (e: DragEvent) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"),
    ondrop: (e: DragEvent) => { e.preventDefault(); drop.classList.remove("over"); void take(e.dataTransfer?.files[0]); } },
    h("h2", null, "Carica gli ordini degli ultimi mesi"),
    h("p", { class: "soft" }, "Un file Excel o CSV dal tuo gestionale, con una riga per articolo. Resta su questo computer: non viene inviato a nessuno."),
    h("div", { class: "row" }, input, h("button", { class: "btn", type: "button", onclick: () => input.click() }, "Scegli il file"),
      h("button", { class: "btn ghost", type: "button", onclick: openSample }, "Guarda un esempio"), h("button", { class: "btn ghost", type: "button", onclick: () => download("modello-semaforo.csv", TEMPLATE) }, "Scarica il modello")),
    message);
  return [
    h("section", null, h("h1", null, "Questo ordine ti conviene?"), h("p", { class: "lead" }, "Il gestionale guarda solo la merce. Semaforo conta anche il lavoro, il corriere, i resi e l'attesa per essere pagato."),
      h("div", { style: "margin-top:28px" }, orderCheck())),
    h("section", null, drop)];
}

export function columnsView(refresh: () => void): Kid {
  const p = pending;
  if (!p) { location.hash = ""; return null; }
  const header = p.rows[p.headerRow] ?? [], margin = p.margin ? readTyped(p.margin) : null;
  const result = buildOrders(p.rows, { ...p, assumedMarginPct: margin === null ? null : Math.min(95, Math.max(0, margin)) });
  const example = (i: number | undefined) => { const c = i === undefined ? "" : p.rows[p.headerRow + 1]?.[i]; return c instanceof Date ? c.toLocaleDateString("it-IT", { timeZone: "UTC" }) : c == null ? "" : String(c); };
  const pick = (f: Field) => h("label", null, FIELD_LABELS[f], h("select", { id: `col-${f}`, onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v === "") delete p.mapping[f]; else p.mapping[f] = +v; refresh(); } },
    h("option", { value: "" }, "Non c'è"), header.map((t, i) => (t == null || String(t).trim() === "" ? null : h("option", { value: String(i), selected: p.mapping[f] === i }, String(t))))),
    h("small", null, example(p.mapping[f]) && `Prima riga: ${example(p.mapping[f]).slice(0, 40)}`));
  const main: Field[] = ["order", "customer", "date", "item", "qty", "amount", "unitCost", "cost"], rest = FIELDS.filter((f) => !main.includes(f));
  const s = result.skippedRows, notes = [
    result.withoutCost > 0 && `${plural(result.withoutCost, "ordine lasciato", "ordini lasciati")} fuori perché manca il costo della merce.`,
    result.assumedCost > 0 && `In ${plural(result.assumedCost, "ordine", "ordini")} il costo della merce è stimato con un margine del ${p.margin}%.`,
    s.noCustomer > 0 && `${plural(s.noCustomer, "riga saltata", "righe saltate")} perché manca il cliente.`, s.noAmount > 0 && `${plural(s.noAmount, "riga saltata", "righe saltate")} perché manca l'importo.`,
    s.totals > 0 && `${plural(s.totals, "riga di totale ignorata", "righe di totale ignorate")}.`, result.withoutDate > 0 && `${plural(result.withoutDate, "ordine", "ordini")} senza una data leggibile.`,
  ].filter((x): x is string => !!x);
  const missingCost = result.error === null && (result.withoutCost > 0 || p.margin !== "");
  return h("section", null, h("h1", null, "Le colonne sono giuste?"), h("p", { class: "lead" }, `Le ho riconosciute dai titoli di ${p.name}. Correggi quelle sbagliate.`),
    h("div", { class: "map" }, main.map(pick)), h("details", { open: rest.some((f) => p.mapping[f] !== undefined) }, h("summary", null, "Colonne facoltative, per un conto più preciso"), h("div", { class: "map" }, rest.map(pick))),
    missingCost && h("div", { class: "note" }, h("label", { style: "max-width:420px" }, "Quanto guadagni di solito sulla merce?", h("small", null, "Vale solo per gli ordini senza costo. Se lo lasci vuoto restano fuori."),
      h("span", { class: "unit" }, h("input", { id: "margin", inputmode: "decimal", value: p.margin, onchange: (e: Event) => { p.margin = (e.target as HTMLInputElement).value.trim(); refresh(); } }), h("b", null, "%")))),
    h("div", { style: "margin-top:26px" }, result.error ? h("p", { class: "error", role: "alert" }, result.error) : h("p", null, h("strong", null, `${plural(result.orders.length, "ordine pronto", "ordini pronti")} su ${plural(result.rows, "riga", "righe")}.`)),
      !result.error && notes.map((n) => h("p", { class: "soft" }, n))),
    h("div", { class: "row", style: "margin-top:20px" }, h("button", { class: "btn", type: "button", disabled: !!result.error || !result.orders.length, onclick: () => { setOrders(fillPaymentDays(result.orders), p.name, false, notes); pending = null; location.hash = "riepilogo"; } }, "Fai i conti"),
      h("a", { class: "btn ghost", href: "#" }, "Annulla")));
}
