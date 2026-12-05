"use client";
import * as React from "react";
import { api, API_MODE } from "@/lib/api-session";

/** What the handheld flows ask of people. A company sets these; the defaults match how the flows worked before they were configurable. */
export interface HandheldRules {
  /** Scan the shelf label before picking from it. */
  confirmLocation: boolean;
  /** A short pick must say why. */
  shortPickReason: boolean;
  /** First expired, first out: off, warn, or refuse the older-first mistake. */
  fefo: "off" | "warn" | "block";
}
export const DEFAULT_RULES: HandheldRules = { confirmLocation: true, shortPickReason: false, fefo: "warn" };
const KEY = "wms.handheldRules";
const listeners = new Set<() => void>();
let cache: HandheldRules | null = null;

const readLocal = (): HandheldRules => { try { return { ...DEFAULT_RULES, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<HandheldRules>) }; } catch { return DEFAULT_RULES; } };
const set = (r: HandheldRules) => { cache = r; listeners.forEach((l) => l()); };

/** Saves rules: on the server for a company (an Admin), or in this browser in the demo. */
export async function saveHandheldRules(patch: Partial<HandheldRules>): Promise<void> {
  const next = { ...(cache ?? DEFAULT_RULES), ...patch };
  if (API_MODE) await api.setDevicePolicy({ rules: patch });
  else { try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ } }
  set(next);
}

export function useHandheldRules(): HandheldRules {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (!cache) {
      if (API_MODE) api.devicePolicy().then((p) => set({ ...DEFAULT_RULES, ...p.rules })).catch(() => set(DEFAULT_RULES));
      else set(readLocal());
    }
    return () => { listeners.delete(l); };
  }, []);
  return cache ?? DEFAULT_RULES;
}
