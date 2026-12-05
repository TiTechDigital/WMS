import type { ScannerConfig } from "./scanner-config";

/** One key press as the browser saw it. `t` is a millisecond clock. */
export interface KeyEvt { key: string; t: number }
export interface Detected {
  config: Pick<ScannerConfig, "suffix" | "prefix" | "maxGapMs">;
  /** What the scans looked like once the ending key and prefix were taken off. */
  codes: string[];
  /** Slowest gap between two keys, in ms. */
  slowestGapMs: number;
  /** Plain-language problems: nothing here stops the settings being applied, but the person should know. */
  warnings: ("no-end-key" | "mixed-end-keys" | "looks-typed" | "too-short")[];
}

const printable = (e: KeyEvt) => e.key.length === 1;

/**
 * Works out how a scanner talks from a few scans of different barcodes: which key ends a scan, whether it starts with a fixed
 * symbol, and how fast it types. Settings are a guess from what was seen, so the caller shows them before applying.
 */
export function detectScanner(scans: KeyEvt[][]): Detected | null {
  const usable = scans.filter((s) => s.some(printable));
  if (!usable.length) return null;
  const warnings = new Set<Detected["warnings"][number]>();

  const ends = usable.map((s) => { const last = s[s.length - 1]?.key; return last === "Enter" || last === "Tab" ? last : null; });
  const distinct = new Set(ends);
  let suffix: "Enter" | "Tab" = "Enter";
  if (distinct.size > 1) warnings.add("mixed-end-keys");
  const first = ends.find((e) => e !== null);
  if (first) suffix = first; else warnings.add("no-end-key");

  const bodies = usable.map((s) => s.filter(printable));
  const codes = bodies.map((b) => b.map((e) => e.key).join(""));

  // A prefix is a fixed run of symbols that starts every scan. Letters and digits are never taken as a prefix: they are more likely the code itself.
  let prefix = "";
  if (codes.length > 1) {
    const base = codes[0];
    for (let i = 0; i < Math.min(4, base.length); i++) {
      const ch = base[i];
      if (/[A-Za-z0-9]/.test(ch) || !codes.every((c) => c[i] === ch)) break;
      prefix += ch;
    }
  }

  let slowest = 0; const gaps: number[] = [];
  for (const b of bodies) for (let i = 1; i < b.length; i++) { const g = b[i].t - b[i - 1].t; gaps.push(g); slowest = Math.max(slowest, g); }
  slowest = Math.round(slowest);
  const median = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 0;
  if (median > 100) warnings.add("looks-typed");
  if (codes.some((c) => c.length - prefix.length < 4)) warnings.add("too-short");

  return {
    config: { suffix, prefix, maxGapMs: Math.min(500, Math.max(40, Math.ceil(slowest * 2.5))) },
    codes: codes.map((c) => c.slice(prefix.length)),
    slowestGapMs: slowest,
    warnings: [...warnings],
  };
}
