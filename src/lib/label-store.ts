"use client";
import * as React from "react";
import { api, API_MODE } from "@/lib/api-session";
import { renderZpl, validateTemplate, type LabelKind, type LabelTemplate } from "@/lib/label-template";
import { renderZpl as renderDesignZpl, withGlobals } from "@/lib/design";
import { defaultDesignFor, useDesigns } from "@/lib/design-store";

/** The company's own label designs. On a server they belong to the company; in the demo they are kept in this browser. */
const KEY = "wms.labelTemplates";
type Map_ = Partial<Record<LabelKind, LabelTemplate>>;
let cache: Map_ | null = null;
const listeners = new Set<() => void>();
const set = (m: Map_) => { cache = m; listeners.forEach((l) => l()); };
const readLocal = (): Map_ => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Map_; } catch { return {}; } };

export async function saveLabelTemplate(t: LabelTemplate): Promise<void> {
  const problems = validateTemplate(t);
  if (problems.length) throw new Error(problems[0]);
  if (API_MODE) await api.saveLabelTemplate(t.kind, t);
  else { try { localStorage.setItem(KEY, JSON.stringify({ ...readLocal(), [t.kind]: t })); } catch { /* storage unavailable */ } }
  set({ ...(cache ?? {}), [t.kind]: t });
}
export async function removeLabelTemplate(kind: LabelKind): Promise<void> {
  if (API_MODE) await api.deleteLabelTemplate(kind);
  else { try { const m = readLocal(); delete m[kind]; localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage unavailable */ } }
  const m = { ...(cache ?? {}) }; delete m[kind]; set(m);
}

/** The ZPL for a label: the company's design when it has one that is valid, otherwise the standard label. */
export function zplWith(templates: Map_, kind: LabelKind, data: Record<string, string | number | undefined>, standard: () => string): string {
  const d = defaultDesignFor(kind);
  if (d) { try { return renderDesignZpl(d, withGlobals(data)); } catch { /* fall back to the older design or the standard label */ } }
  const t = templates[kind];
  if (t && validateTemplate(t).length === 0) { try { return renderZpl(t, data); } catch { /* fall back to the standard label */ } }
  return standard();
}

export function useLabelTemplates() {
  useDesigns();
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (!cache) {
      if (API_MODE) api.labelTemplates().then((r) => set(r.templates as Map_)).catch(() => set({}));
      else set(readLocal());
    }
    return () => { listeners.delete(l); };
  }, []);
  const templates = cache ?? {};
  return { templates, zplFor: (kind: LabelKind, data: Record<string, string | number | undefined>, standard: () => string) => zplWith(templates, kind, data, standard) };
}
