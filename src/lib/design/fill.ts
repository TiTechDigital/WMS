import type { Data, Row } from "./types";

/** Replace {field} in text; unknown fields become empty so a missing value never prints "{x}". */
export function fill(text: string, data: Data | Row): string {
  return text.replace(/\{([a-zA-Z0-9_.]+)\}/g, (_m, k) => { const v = (data as Data)[k]; return v === undefined || v === null ? "" : String(v); });
}
export const fieldsIn = (text: string): string[] => [...text.matchAll(/\{([a-zA-Z0-9_.]+)\}/g)].map((m) => m[1]);
