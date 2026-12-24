import { askView, isAsk } from "./ask.ts";
import { orderCheck } from "./check.ts";
import { costsView } from "./costs.ts";
import { h, swap, type Kid } from "./dom.ts";
import { logo } from "./logo.ts";
import { columnsView, startView } from "./start.ts";
import { prepare, type ErpOrder } from "../src/prepare.ts";
import { plural } from "../src/advice.ts";
import { cleanSettings } from "../src/settings.ts";
import { hasRanges, setOrders, setRange, state, trouble, type Live, type Range } from "./state.ts";
import { customersView, customerView, ordersView, reportView, summaryView } from "./views.ts";

const root = document.getElementById("app")!;
const PAGES: [string, string][] = [["riepilogo", "Riepilogo"], ["posso", "Posso?"], ["clienti", "Clienti"], ["ordini", "Ordini"], ["prova", "Prova un ordine"], ["costi", "I tuoi costi"]];

function content(page: string): Kid {
  if (state.live && !state.orders?.length && page !== "costi" && !(isAsk(page) && state.everything.length)) return h("section", null, h("h1", null, state.everything.length ? "Nessuna consegna in questo periodo" : "Aspetto le prime consegne"),
    h("p", { class: "lead" }, state.everything.length ? "Scegli un periodo più lungo qui in alto." : "Appena nel gestionale c'è un documento di trasporto confermato, qui compaiono i conti. L'aggiornamento è ogni ora."));
  if (page === "colonne" && !state.live) return columnsView(render);
  if (page === "costi") return costsView(render);
  if (!state.orders) return startView(render);
  if (isAsk(page)) return askView(page, render);
  if (page === "clienti") return customersView();
  if (page === "ordini") return ordersView();
  if (page === "rapporto") return reportView();
  if (page === "prova") return h("section", null, h("h1", null, "Questo ordine ti conviene?"), h("p", { class: "lead" }, "Scegli il cliente per contare anche i suoi resi e i suoi tempi di pagamento."), h("div", { style: "margin-top:28px" }, orderCheck()));
  const one = page.match(/^cliente-(\d+)$/);
  return one ? customerView(+one[1]!) : page === "" && !state.live ? startView(render) : summaryView();
}

let shown = "";
function render(): void {
  const page = location.hash.slice(1), y = scrollY, focus = document.activeElement?.id;
  const live = state.live, at = live?.lastSync ? new Date(live.lastSync).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  const tab = live && page === "" ? "riepilogo" : page.startsWith("cliente-") ? "clienti" : page === "rapporto" ? "riepilogo" : isAsk(page) ? "posso" : page;
  swap(root, h("header", { class: "top" }, h("div", { class: "wrap" }, h("a", { class: "brand", href: state.orders ? "#riepilogo" : "#" }, logo(26), "Semaforo"),
    h("nav", { "aria-label": "Pagine" }, (state.orders ? PAGES : [["", "Inizio"], ["costi", "I tuoi costi"]] as [string, string][]).map(([id, label]) => h("a", { href: `#${id}`, "aria-current": id === tab && "page" }, label))),
    state.orders && h("div", { class: "source" }, hasRanges() && h("select", { id: "range", "aria-label": "Periodo", onchange: (e: Event) => { setRange((e.target as HTMLSelectElement).value as Range); render(); } },
      ([["90", "Ultimi 3 mesi"], ["365", "Ultimi 12 mesi"], ["all", "Tutto"]] as const).map(([v, t]) => h("option", { value: v, selected: v === state.range }, t))),
    live ? h("span", null, at ? `Aggiornato ${at}` : "Mai aggiornato") : h("span", { title: state.source }, state.source), !live && h("button", { type: "button", onclick: () => { setOrders(null, "", false); if (location.hash) location.hash = ""; else render(); } }, "Cambia file")))),
  h("div", { id: "trouble", role: "alert" }),
  h("main", { id: "main", class: "wrap", tabindex: "-1" }, content(page)));
  // Same page redrawn: stay where the person was. New page: start from the top.
  if (page === shown || (isAsk(page) && isAsk(shown))) { scrollTo(0, y); if (focus) document.getElementById(focus)?.focus({ preventScroll: true }); } else scrollTo(0, 0);
  shown = page;
  document.title = tab ? `${PAGES.find(([id]) => id === tab)?.[1] ?? "Semaforo"} | Semaforo` : "Semaforo";
}
trouble.show = (message) => swap(document.getElementById("trouble")!, message && h("p", { class: "wrap error", style: "padding-top:16px" }, message));

async function startLive(): Promise<void> {
  try {
    const r = await fetch("api/data");
    if (r.status === 401) { location.reload(); return; } // the service then says how to open it again
    if (!r.ok) throw new Error();
    const d = (await r.json()) as Live & { settings: unknown; orders: ErpOrder[] }, ready = prepare(d.orders, d.today);
    state.live = { name: d.name, today: d.today, lastSync: d.lastSync, hourCents: d.hourCents, facts: d.facts, priceCents: d.priceCents, guarantee: d.guarantee, avoided: d.avoided };
    state.settings = cleanSettings(d.settings);
    setOrders(ready.orders, "", false, ready.withoutCost ? [`${plural(ready.withoutCost, "consegna lasciata", "consegne lasciate")} fuori perché manca il costo della merce: scrivi il costo degli articoli nel gestionale.`] : []);
    if (hasRanges()) setRange("90");
    render();
  } catch {
    swap(root, h("div", { class: "wrap boot" }, h("p", { class: "error", role: "alert" }, "Semaforo non risponde."), h("button", { class: "btn", type: "button", style: "margin-top:16px", onclick: () => location.reload() }, "Riprova")));
  }
}
addEventListener("hashchange", render);
document.querySelector(".skip")!.addEventListener("click", (e) => { e.preventDefault(); document.getElementById("main")?.focus(); });
if (document.documentElement.hasAttribute("data-live")) void startLive(); else render();
