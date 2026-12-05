"use client";

import * as React from "react";
import { LOCALE_STORAGE_KEY, detectLocale, isLocale, lookup, setCurrentLocale, type Locale } from "./index";

interface Ctx { locale: Locale; setLocale: (l: Locale) => void }
const LocaleCtx = React.createContext<Ctx>({ locale: "en", setLocale: () => {} });
export const useLocale = () => React.useContext(LocaleCtx);

const ATTRS = ["placeholder", "aria-label", "title", "alt"];
const SKIP = "script,style,textarea,input,[contenteditable=true],[data-no-i18n]";

/**
 * Safety net: a text that is exactly one of our English UI texts but was not wrapped where it is drawn (a heading kept in a data
 * table, a label in a chart) is translated in the page itself. Texts written through t() are already translated and are left alone.
 */
function translateTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) {
    const n = root as Text;
    if (n.parentElement?.closest(SKIP)) return;
    const out = lookup(n.data);
    if (out !== undefined) n.data = out;
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (el.closest(SKIP)) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode())) translateTree(n);
  for (const e of [el, ...Array.from(el.querySelectorAll(ATTRS.map((a) => `[${a}]`).join(",")))]) {
    for (const a of ATTRS) {
      const v = e.getAttribute(a);
      if (v) { const out = lookup(v); if (out !== undefined) e.setAttribute(a, out); }
    }
  }
}

/**
 * Holds the chosen language. Screens call the plain t() while rendering, so a change of language re-creates the page below
 * (the key); the language is read from storage after the first paint to keep the server and browser output identical.
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>("en");
  React.useEffect(() => {
    let l: Locale = "en";
    try {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      l = isLocale(saved) ? saved : detectLocale(navigator.languages ?? [navigator.language]);
    } catch { /* storage blocked: browser language only */ }
    setCurrentLocale(l);
    document.documentElement.lang = l;
    setLocaleState(l);
  }, []);
  const setLocale = React.useCallback((l: Locale) => {
    setCurrentLocale(l);
    document.documentElement.lang = l;
    try { window.localStorage.setItem(LOCALE_STORAGE_KEY, l); } catch { /* ignore */ }
    setLocaleState(l);
  }, []);
  React.useEffect(() => {
    if (locale === "en") return;
    translateTree(document.body);
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "childList") r.addedNodes.forEach((n) => translateTree(n));
        else if (r.type === "characterData") translateTree(r.target);
        else if (r.type === "attributes" && r.target instanceof Element) translateTree(r.target);
      }
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    return () => obs.disconnect();
  }, [locale]);
  const value = React.useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  return (
    <LocaleCtx.Provider value={value}>
      <React.Fragment key={locale}>{children}</React.Fragment>
    </LocaleCtx.Provider>
  );
}
