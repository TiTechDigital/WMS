export const WIDGETS = [
  { id: "alerts-kpis", label: "Alert counts and cycle times" },
  { id: "ops-kpis", label: "Shipped orders, value, returns and stock value" },
  { id: "shelf-life", label: "Stock value by shelf life" },
  { id: "alerts", label: "Alert list" },
] as const;
export type WidgetId = (typeof WIDGETS)[number]["id"];
export const DEFAULT_WIDGETS: WidgetId[] = WIDGETS.map((w) => w.id);

/** Keep only known ids, once each, in the order the user saved. Anything else falls back to the defaults. */
export function normalizeWidgets(stored: unknown): WidgetId[] {
  if (!Array.isArray(stored)) return DEFAULT_WIDGETS;
  const known = new Set<string>(DEFAULT_WIDGETS);
  const seen = new Set<string>();
  const out: WidgetId[] = [];
  for (const x of stored) if (typeof x === "string" && known.has(x) && !seen.has(x)) { seen.add(x); out.push(x as WidgetId); }
  return out;
}

export function moveWidget(list: WidgetId[], id: WidgetId, dir: -1 | 1): WidgetId[] {
  const i = list.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
