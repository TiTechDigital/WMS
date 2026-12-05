import type { FastifyRequest } from "fastify";
import { MESSAGES, WORDS } from "./i18n-messages.js";

export type Locale = "en" | "it" | "sq";

/** The language the browser asked for: the app's own header first, then the browser's preference. English when unknown. */
export function localeOf(req: Pick<FastifyRequest, "headers">): Locale {
  const raw = String(req.headers["x-locale"] ?? req.headers["accept-language"] ?? "").toLowerCase();
  for (const part of raw.split(",")) {
    const base = part.trim().split(/[-;_]/)[0];
    if (base === "it" || base === "sq" || base === "en") return base;
  }
  return "en";
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
interface Entry { re: RegExp; to: Record<"it" | "sq", string> }
const exact = new Map<string, Record<"it" | "sq", string>>();
const patterns: Entry[] = [];
for (const [en, it, sq] of MESSAGES) {
  if (!/\{\d+\}/.test(en)) { exact.set(en, { it, sq }); continue; }
  const re = new RegExp("^" + en.split(/(\{\d+\})/).map((p) => (/^\{\d+\}$/.test(p) ? "(.+?)" : escapeRe(p))).join("") + "$", "s");
  patterns.push({ re, to: { it, sq } });
}
// Longest template first, so a specific sentence wins over a generic one.
patterns.sort((a, b) => b.re.source.length - a.re.source.length);

function word(s: string, l: "it" | "sq"): string {
  const hit = exact.get(s) ?? WORDS[s] ?? WORDS[s.toLowerCase()];
  if (!hit) return s;
  return typeof hit === "string" ? hit : hit[l];
}

/** Translates a message the API wrote in English. Unknown text is returned unchanged. Values inside a sentence (a status, a code) are translated when they are known words. */
export function translate(message: string, locale: Locale): string {
  if (locale === "en") return message;
  const hit = exact.get(message);
  if (hit) return hit[locale];
  for (const p of patterns) {
    const m = p.re.exec(message);
    if (m) return p.to[locale].replace(/\{(\d+)\}/g, (_, i) => word(m[Number(i) + 1] ?? "", locale));
  }
  return message;
}
