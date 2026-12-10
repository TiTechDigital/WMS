import { t } from "@/lib/i18n";
import { REFERENCE_NOW } from "@/lib/constants";

const nf = new Intl.NumberFormat("en-US");
const nfCompact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const cf = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const cf2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

export const formatNumber = (n: number) => nf.format(n);
export const formatCompact = (n: number) => nfCompact.format(n);
export const formatCurrency = (n: number, cents = false) => (cents ? cf2 : cf).format(n);
export const formatPercent = (n: number, digits = 1) => `${n.toFixed(digits)}%`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

export const TIME_ZONES = ["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Rome", "Asia/Tokyo"] as const;
export const TZ_STORAGE_KEY = "wms.display.tz";
let displayTz = "UTC";
const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** All dates are shown in one zone chosen by the user (default UTC, which is also deterministic for SSR). */
export function setDisplayTimeZone(tz: string) {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); displayTz = tz; } catch { displayTz = "UTC"; }
}
export const getDisplayTimeZone = () => displayTz;

/** Calendar fields of an instant in the display zone. */
function fields(iso: string) {
  const d = new Date(iso);
  if (displayTz === "UTC") return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
  let f = fmtCache.get(displayTz);
  if (!f) { f = new Intl.DateTimeFormat("en-GB", { timeZone: displayTz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }); fmtCache.set(displayTz, f); }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, m: p.month - 1, d: p.day, h: p.hour % 24, min: p.minute };
}

/**
 * Day-first with month name ("06 Nov 2026") so dates are unambiguous across US/EU sites.
 * Times are in the display time zone, UTC unless the user picked another in their profile.
 */
export function formatDate(iso: string) {
  const f = fields(iso);
  return `${pad(f.d)} ${MONTHS[f.m]} ${f.y}`;
}
export function formatShortDate(iso: string) {
  const f = fields(iso);
  return `${pad(f.d)} ${MONTHS[f.m]}`;
}
export function formatDateTime(iso: string) {
  const f = fields(iso);
  return `${pad(f.d)} ${MONTHS[f.m]}, ${pad(f.h)}:${pad(f.min)}`;
}
export function formatTime(iso: string) {
  const f = fields(iso);
  return `${pad(f.h)}:${pad(f.min)}`;
}
export function formatRelative(iso: string, now: Date = REFERENCE_NOW) {
  const diff = now.getTime() - new Date(iso).getTime();
  const abs = Math.abs(diff);
  const future = diff < 0;
  const m = Math.round(abs / 60000);
  let s: string;
  if (m < 1) return t("just now");
  if (m < 60) s = `${m}m`;
  else if (m < 60 * 24) s = `${Math.round(m / 60)}h`;
  else s = `${Math.round(m / 1440)}d`;
  return future ? t("in {v0}", { v0: s }) : t("{v0} ago", { v0: s });
}
export function toISODate(d: Date) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
