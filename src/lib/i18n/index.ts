import { it } from "./it";
import { sq } from "./sq";

export type Locale = "en" | "it" | "sq";
export const LOCALES: { code: Locale; label: string; short: string }[] = [
  { code: "en", label: "English", short: "EN" },
  { code: "it", label: "Italiano", short: "IT" },
  { code: "sq", label: "Shqip", short: "SQ" },
];
export const LOCALE_STORAGE_KEY = "wms.locale";
const DICT: Record<Locale, Record<string, string>> = { en: {}, it, sq };

let current: Locale = "en";
/** Keys asked for but not found while a non-English language is active (the browser tests and the coverage check read this). */
export const missing = new Set<string>();
if (typeof window !== "undefined") (window as unknown as { __i18nMissing?: Set<string> }).__i18nMissing = missing;

export const getLocale = () => current;
/** Used by the provider only. */
export function setCurrentLocale(l: Locale) { current = l; }
export const isLocale = (v: unknown): v is Locale => v === "en" || v === "it" || v === "sq";

/** The language the browser prefers, if we speak it. */
export function detectLocale(languages: readonly string[] | undefined): Locale {
  for (const l of languages ?? []) {
    const base = l.toLowerCase().split("-")[0];
    if (base === "it") return "it";
    if (base === "sq") return "sq";
    if (base === "en") return "en";
  }
  return "en";
}

/**
 * Fills `{name}` from `vars`. `{count:one|other}` picks the first form when the number `count` is 1 and the second otherwise,
 * so each language can spell its own plural ("{n} order{n:|s}", "{n} ordin{n:e|i}").
 */
function fill(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{(\w+)(?::([^|{}]*)\|([^{}]*))?\}/g, (m, k: string, one?: string, other?: string) => {
    if (!(k in vars)) return m;
    if (one === undefined) return String(vars[k] ?? "");
    return Number(vars[k]) === 1 ? one : (other ?? "");
  });
}

/**
 * Translates an English text. The English text itself is the key, so a screen always reads correctly even where a translation is missing.
 * `{name}` markers are filled from `vars`.
 */
export function t(text: string, vars?: Record<string, string | number | null | undefined>): string {
  let out = text;
  if (current !== "en") {
    const hit = DICT[current][text];
    if (hit !== undefined) out = hit;
    else if (/[A-Za-z]{2}/.test(text)) missing.add(text);
  }
  return vars ? fill(out, vars) : out;
}

/** The translation of a text that is exactly an English UI text (spaces around it are kept), or undefined. */
export function lookup(text: string): string | undefined {
  if (current === "en") return undefined;
  const core = text.trim();
  if (core.length < 2) return undefined;
  const hit = DICT[current][core];
  return hit === undefined || hit === core ? undefined : text.replace(core, hit);
}

/** Translates plain-text children (a string, or a list whose entries are strings); drawn elements pass through. */
export function txNode<T>(children: T): T {
  if (typeof children === "string") return tx(children);
  if (Array.isArray(children)) return children.map((c) => (typeof c === "string" ? tx(c) : c)) as unknown as T;
  return children;
}

/** Same as t, for a text that may not be an English UI text at all (a name from the data): unknown text passes through untouched and is not reported. */
export function tx<T>(text: T): T {
  return (typeof text === "string" && current !== "en" && DICT[current][text] !== undefined ? DICT[current][text] : text) as T;
}

export { I18nProvider, useLocale } from "./provider";
