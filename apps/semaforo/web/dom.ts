export type Kid = Node | string | number | null | undefined | false | Kid[];
type Props = Record<string, unknown>;

/** Builds an element. Text always goes in as text, so names and codes from a file can never become markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "value") (el as HTMLInputElement).value = String(v);
    else if (k === "style") el.style.cssText = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, kids);
  return el;
}
export function add(el: Node, kids: Kid[]): void {
  for (const k of kids) {
    if (Array.isArray(k)) add(el, k);
    else if (k instanceof Node) el.appendChild(k);
    else if (k !== null && k !== undefined && k !== false) el.appendChild(document.createTextNode(String(k)));
  }
}
export const swap = (el: Element, ...kids: Kid[]) => { el.replaceChildren(); add(el, kids); };

export function download(name: string, content: string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** For a spreadsheet: semicolons, Italian decimals, and no cell that Excel could run as a formula. */
export const csv = (rows: (string | number)[][]) => "﻿" + rows.map((r) => r.map((c) => {
  if (typeof c === "number") return String(c).replace(".", ",");
  const safe = /^[=+\-@\t\r]/.test(c) ? "'" + c : c;
  return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}).join(";")).join("\r\n");
