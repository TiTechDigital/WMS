import { DEFAULTS, type Settings, type Tariff } from "./engine.ts";

const LIMITS = {
  hourCents: [0, 20_000], minutesPerOrder: [0, 600], minutesPerLine: [0, 240], minutesPerPiece: [0, 60], courierCents: [0, 1_000_000],
  returnCents: [0, 1_000_000], moneyPct: [0, 50], defaultDaysToPay: [0, 720], targetPct: [0, 90],
} as const satisfies Partial<Record<keyof Settings, readonly [number, number]>>;

/** Settings come from a browser, a file or the network: keep only what makes sense, and use the usual value for the rest. */
export function cleanSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Settings = { ...DEFAULTS, tariffs: [], courierByCustomer: {} };
  for (const [k, [min, max]] of Object.entries(LIMITS) as [keyof typeof LIMITS, readonly [number, number]][]) {
    const v = r[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.min(max, Math.max(min, k.endsWith("Cents") ? Math.round(v) : v));
  }
  if (Array.isArray(r.tariffs)) out.tariffs = r.tariffs.slice(0, 50).filter((t): t is Tariff =>
    !!t && typeof t === "object" && Number.isFinite(t.upToKg) && t.upToKg > 0 && t.upToKg <= 100_000 && Number.isFinite(t.cents) && t.cents >= 0 && t.cents <= 10_000_000)
    .map((t) => ({ upToKg: t.upToKg, cents: Math.round(t.cents) })).sort((a, b) => a.upToKg - b.upToKg);
  if (r.courierByCustomer && typeof r.courierByCustomer === "object") out.courierByCustomer = Object.fromEntries(
    Object.entries(r.courierByCustomer).filter(([c, v]) => c.length <= 200 && typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10_000_000).slice(0, 5000)
      .map(([c, v]) => [c, Math.round(v as number)]));
  return out;
}
