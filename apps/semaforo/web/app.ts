import { orderCheck } from "./check.ts";
import { costsView } from "./costs.ts";
import { h, swap, type Kid } from "./dom.ts";
import { columnsView, startView } from "./start.ts";
import { setOrders, state } from "./state.ts";
import { customersView, customerView, ordersView, reportView, summaryView } from "./views.ts";

const root = document.getElementById("app")!;
const PAGES: [string, string][] = [["riepilogo", "Riepilogo"], ["clienti", "Clienti"], ["ordini", "Ordini"], ["prova", "Prova un ordine"], ["costi", "I tuoi costi"]];

function content(page: string): Kid {
  if (page === "colonne") return columnsView(render);
  if (page === "costi") return costsView(render);
  if (!state.orders) return startView(render);
  if (page === "clienti") return customersView();
  if (page === "ordini") return ordersView();
  if (page === "rapporto") return reportView();
  if (page === "prova") return h("section", null, h("h1", null, "Questo ordine ti conviene?"), h("p", { class: "lead" }, "Scegli il cliente per contare anche i suoi resi e i suoi tempi di pagamento."), h("div", { style: "margin-top:28px" }, orderCheck()));
  const one = page.match(/^cliente-(\d+)$/);
  return one ? customerView(+one[1]!) : page === "" ? startView(render) : summaryView();
}

let shown = "";
function render(): void {
  const page = location.hash.slice(1), y = scrollY, focus = document.activeElement?.id;
  const tab = page.startsWith("cliente-") ? "clienti" : page === "rapporto" ? "riepilogo" : page;
  swap(root, h("header", { class: "top" }, h("div", { class: "wrap" }, h("a", { class: "brand", href: state.orders ? "#riepilogo" : "#" }, h("span", { class: "mini", "aria-hidden": "true" }, h("i"), h("i"), h("i")), "Semaforo"),
    h("nav", { "aria-label": "Pagine" }, (state.orders ? PAGES : [["", "Inizio"], ["costi", "I tuoi costi"]] as [string, string][]).map(([id, label]) => h("a", { href: `#${id}`, "aria-current": id === tab && "page" }, label))),
    state.orders && h("div", { class: "source" }, h("span", { title: state.source }, state.source), h("button", { type: "button", onclick: () => { setOrders(null, "", false); if (location.hash) location.hash = ""; else render(); } }, "Cambia file")))),
  h("main", { id: "main", class: "wrap", tabindex: "-1" }, content(page)));
  // Same page redrawn: stay where the person was. New page: start from the top.
  if (page === shown) { scrollTo(0, y); if (focus) document.getElementById(focus)?.focus({ preventScroll: true }); } else scrollTo(0, 0);
  shown = page;
  document.title = tab ? `${PAGES.find(([id]) => id === tab)?.[1] ?? "Semaforo"} | Semaforo` : "Semaforo";
}
addEventListener("hashchange", render);
document.querySelector(".skip")!.addEventListener("click", (e) => { e.preventDefault(); document.getElementById("main")?.focus(); });
render();
