import { euro, euroExact, plural } from "../src/advice.ts";
import { DEFAULTS, measuredPicking, type Settings } from "../src/engine.ts";
import { hourlyCost } from "../src/scenarios.ts";
import { readTyped } from "./check.ts";
import { h, swap, type Kid } from "./dom.ts";
import { model, setSettings, state } from "./state.ts";

const show = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
type NumberKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
const pay = { gross: "1700", months: "14", contributions: "30", hours: "1700" };

export function costsView(refresh: () => void): Kid {
  const status = h("span");
  const report = () => { const t = model().totals; swap(status, state.orders ? `Con questi costi: ${plural(t.lights.red, "ordine", "ordini")} in perdita, restano ${euro(t.result)}.` : "Questi costi valgono per il semaforo."); };
  const save = (patch: Partial<Settings>, redraw = false) => { setSettings({ ...state.settings, ...patch }); if (redraw) refresh(); else report(); };
  const field = (k: NumberKey, label: string, unit: string, help = "") => {
    const cents = k.endsWith("Cents"), now = () => show(state.settings[k] / (cents ? 100 : 1));
    return h("label", null, label, help && h("small", null, help), h("span", { class: "unit" }, h("input", { id: `cost-${k}`, inputmode: "decimal", autocomplete: "off", value: now(), onchange: (e: Event) => {
      const el = e.target as HTMLInputElement, v = readTyped(el.value);
      if (v !== null) save({ [k]: cents ? Math.round(v * 100) : v });
      el.value = now(); // shows what was really kept, also after a typo or a value out of range
    } }), h("b", null, unit)));
  };
  const result = h("p", { style: "margin-top:12px" });
  const work = () => { const n = (k: keyof typeof pay) => readTyped(pay[k]) ?? 0; return hourlyCost({ grossMonthCents: Math.round(n("gross") * 100), months: n("months"), contributionsPct: n("contributions"), hoursPerYear: n("hours") }); };
  const drawPay = () => swap(result, "Un'ora lavorata costa ", h("strong", null, euroExact(work())), ". ", h("button", { class: "btn ghost", type: "button", onclick: () => save({ hourCents: work() }, true) }, "Usa questo costo"));
  const payField = (k: keyof typeof pay, label: string, unit: string) => h("label", null, label, h("span", { class: "unit" }, h("input", { id: `pay-${k}`, inputmode: "decimal", value: pay[k], oninput: (e: Event) => { pay[k] = (e.target as HTMLInputElement).value; drawPay(); } }), h("b", null, unit)));
  drawPay(); report();
  const minutes = (n: number) => `${String(Math.round(n * 10) / 10).replace(".", ",")} minuti`;
  /** Real figures from the other programs. They are offered, never applied by themselves: the owner decides. */
  const suggestions = () => {
    const hour = state.live?.hourCents, timed = measuredPicking(state.orders ?? [], state.settings), out: Kid[] = [];
    if (hour && hour !== state.settings.hourCents) out.push(h("p", { class: "note" }, `Dalle buste paga: un'ora di magazzino costa in media ${euroExact(hour)}. `, h("button", { class: "btn ghost", type: "button", onclick: () => save({ hourCents: hour }, true) }, "Usa questo costo")));
    if (timed && Math.abs(timed.ratio - 1) > 0.1) out.push(h("p", { class: "note" }, `Dal magazzino: su ${timed.orders} ordini misurati il prelievo dura ${minutes(timed.minutes)}, qui ne sono previsti ${String(Math.round(timed.guessed * 10) / 10).replace(".", ",")}. `,
      h("button", { class: "btn ghost", type: "button", onclick: () => save({ minutesPerLine: Math.round(state.settings.minutesPerLine * timed.ratio * 100) / 100, minutesPerPiece: Math.round(state.settings.minutesPerPiece * timed.ratio * 1000) / 1000 }, true) }, "Usa i tempi misurati")));
    return out;
  };

  const s = state.settings, names = model().list.map((c) => c.customer).sort((a, b) => a.localeCompare(b, "it"));
  const tariff = { kg: "", eur: "" }, own = { customer: "", eur: "0" };
  const plain = (id: string, label: string, unit: string, start: string, set: (v: string) => void) => h("label", null, label, h("span", { class: "unit" }, h("input", { id, inputmode: "decimal", value: start, oninput: (e: Event) => set((e.target as HTMLInputElement).value) }), h("b", null, unit)));
  return [
    h("section", null, h("h1", null, "I tuoi costi"), h("p", { class: "lead" }, "I valori di partenza sono indicativi. Più sono giusti, più il semaforo è affidabile."), state.sample && h("p", { class: "note" }, "Stai guardando l'esempio: le modifiche qui non cambiano i costi della tua azienda.")),
    h("section", null,
      h("fieldset", null, h("legend", null, "Magazzino"), suggestions(), h("div", { class: "set" }, field("hourCents", "Costo di un'ora di lavoro", "€", "Per l'azienda, con i contributi"), field("minutesPerOrder", "Minuti fissi per ordine", "min", "Documenti, imballo, etichetta"), field("minutesPerLine", "Minuti per articolo diverso", "min"), field("minutesPerPiece", "Minuti per ogni pezzo", "min")),
        h("details", null, h("summary", null, "Calcola il costo di un'ora dallo stipendio"), h("div", { class: "set" }, payField("gross", "Lordo al mese", "€"), payField("months", "Mensilità", ""), payField("contributions", "Contributi a carico tuo", "%"), payField("hours", "Ore lavorate in un anno", "ore")), result,
          h("p", { class: "soft small" }, "Comprende il TFR. La percentuale dei contributi cambia da azienda ad azienda: chiedila al consulente del lavoro."))),
      h("fieldset", null, h("legend", null, "Consegna"), h("div", { class: "set" }, field("courierCents", "Una spedizione costa", "€", "Quando il peso non c'è")),
        h("h3", { style: "margin-top:26px" }, "Prezzi del corriere per peso"), s.tariffs.length ? h("table", { style: "max-width:520px" }, h("tbody", null, s.tariffs.map((t, i) => h("tr", null, h("td", null, `Fino a ${show(t.upToKg)} kg`), h("td", { class: "num" }, euroExact(t.cents)),
          h("td", { class: "num" }, h("button", { class: "btn ghost", type: "button", "aria-label": `Togli la fascia fino a ${show(t.upToKg)} kg`, onclick: () => save({ tariffs: s.tariffs.filter((_, j) => j !== i) }, true) }, "Togli")))))) : h("p", { class: "soft" }, "Nessuna fascia: vale il costo fisso qui sopra."),
        h("div", { class: "tariff" }, plain("tariff-kg", "Fino a", "kg", "", (v) => { tariff.kg = v; }), plain("tariff-eur", "Costa", "€", "", (v) => { tariff.eur = v; }), h("button", { class: "btn ghost", type: "button", onclick: () => {
          const kg = readTyped(tariff.kg), eur = readTyped(tariff.eur);
          if (kg && kg > 0 && eur !== null && eur >= 0) save({ tariffs: [...s.tariffs.filter((t) => t.upToKg !== kg), { upToKg: kg, cents: Math.round(eur * 100) }] }, true);
        } }, "Aggiungi")),
        names.length > 0 && [h("h3", { style: "margin-top:30px" }, "Clienti con una consegna diversa"), h("p", { class: "soft" }, "Per esempio chi ritira da te: scrivi 0."),
          Object.keys(s.courierByCustomer).length > 0 && h("table", { style: "max-width:520px" }, h("tbody", null, Object.entries(s.courierByCustomer).map(([c, v]) => h("tr", null, h("td", null, c), h("td", { class: "num" }, euroExact(v)), h("td", { class: "num" },
            h("button", { class: "btn ghost", type: "button", "aria-label": `Togli ${c}`, onclick: () => { const { [c]: _, ...rest } = s.courierByCustomer; save({ courierByCustomer: rest }, true); } }, "Togli")))))),
          h("div", { class: "tariff" }, h("label", null, "Cliente", h("select", { id: "own-customer", onchange: (e: Event) => { own.customer = (e.target as HTMLSelectElement).value; } }, h("option", { value: "" }, "Scegli"), names.map((n) => h("option", { value: n }, n)))), plain("own-eur", "Costa", "€", "0", (v) => { own.eur = v; }),
            h("button", { class: "btn ghost", type: "button", onclick: () => { const eur = readTyped(own.eur); if (own.customer && eur !== null && eur >= 0) save({ courierByCustomer: { ...s.courierByCustomer, [own.customer]: Math.round(eur * 100) } }, true); } }, "Aggiungi"))]),
      h("fieldset", null, h("legend", null, "Resi e pagamenti"), h("div", { class: "set" }, field("returnCents", "Un reso costa", "€", "Trasporto, controllo, rimettere a posto"), field("moneyPct", "Quanto ti costa il denaro", "% l'anno", "Il tasso del fido in banca"), field("defaultDaysToPay", "Giorni per essere pagato", "giorni", "Solo se non si sa quando paga"))),
      h("fieldset", null, h("legend", null, "Quando diventa giallo"), h("div", { class: "set" }, field("targetPct", "Se resta meno del", "%", "Del valore dell'ordine"))),
      h("div", { class: "row", style: "margin-top:36px" }, h("button", { class: "btn ghost", type: "button", onclick: () => save({ ...DEFAULTS, firm: state.settings.firm }, true) }, "Rimetti i valori di partenza"))),
    h("div", { class: "live", "aria-live": "polite", style: "margin-top:44px;border-radius:8px" }, h("div", { class: "wrap" }, status))];
}
