"use client";
import * as React from "react";
import { api, API_MODE } from "@/lib/api-session";
import { designError, fromLegacy, prepareImages, type BarcodeFormat, type Design, type DesignKind, type StoredDesign } from "@/lib/design";
import type { LabelTemplate } from "@/lib/label-template";

/**
 * The company's designs: labels, documents and barcode formats. On a server they belong to the company;
 * in the demo they are kept in this browser. A design that only exists in the old label designer shows up converted.
 */
export type StoreKind = DesignKind | "barcode_format";
export interface StoredItem { id: string; kind: StoreKind; name: string; isDefault: boolean; design: Design | BarcodeFormat | unknown; legacy?: boolean }
const KEY = "wms.designs", LEGACY = "wms.labelTemplates";
let cache: StoredItem[] | null = null;
let loading = false;
const listeners = new Set<() => void>();
const set = (l: StoredItem[]) => { cache = l; listeners.forEach((f) => f()); void warmImages(l); };
const warmImages = async (l: StoredItem[]) => { for (const i of l) if (i.isDefault && i.kind !== "barcode_format") { try { await prepareImages(i.design as Design); } catch { /* the image stays unprinted until it is fixed */ } } };

function readLocal(): StoredItem[] {
  let list: StoredItem[] = [];
  try { list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as StoredItem[]; } catch { /* nothing saved */ }
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY) ?? "{}") as Record<string, LabelTemplate>;
    for (const [kind, t] of Object.entries(old)) if (!list.some((i) => i.kind === kind && i.isDefault)) list.push({ id: `legacy-${kind}`, kind: kind as StoreKind, name: t.name, isDefault: true, design: fromLegacy(t), legacy: true });
  } catch { /* ignore */ }
  return list;
}
const writeLocal = (l: StoredItem[]) => { try { localStorage.setItem(KEY, JSON.stringify(l.filter((i) => !i.legacy))); } catch { /* storage unavailable */ } };

export async function reloadDesigns(): Promise<void> {
  if (API_MODE) { const r = await api.designs(); set(r.designs as StoredItem[]); } else set(readLocal());
}
export function useDesigns(kind?: StoreKind) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (!cache && !loading) { loading = true; reloadDesigns().catch(() => set([])).finally(() => { loading = false; }); }
    return () => { listeners.delete(l); };
  }, []);
  const all = cache ?? [];
  return { loaded: cache !== null, designs: kind ? all.filter((d) => d.kind === kind) : all };
}

/** The design printed for a kind of label or document: the default one, when there is one. */
export const defaultDesignFor = (kind: DesignKind): Design | null => (cache?.find((i) => i.kind === kind && i.isDefault)?.design as Design | undefined) ?? null;

function checkItem(kind: StoreKind, design: unknown) {
  if (kind === "barcode_format") return;
  const err = designError(design);
  if (err) throw new Error(err);
}
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()) + Math.random());

export async function createDesign(kind: StoreKind, name: string, design: Design | BarcodeFormat, isDefault = false): Promise<string> {
  checkItem(kind, design);
  if (API_MODE) { const r = await api.createDesign({ kind, name, design, isDefault }); await reloadDesigns(); return r.id; }
  const list = readLocal();
  if (list.some((i) => i.kind === kind && i.name === name)) throw new Error("A design with this name already exists.");
  const first = !list.some((i) => i.kind === kind && i.isDefault);
  const item: StoredItem = { id: uid(), kind, name, design, isDefault: isDefault || first };
  const next = [...list.map((i) => (item.isDefault && i.kind === kind ? { ...i, isDefault: false } : i)), item];
  writeLocal(next); set(next);
  return item.id;
}
export async function saveDesign(id: string, name: string, design: Design | BarcodeFormat): Promise<void> {
  const cur = cache?.find((i) => i.id === id);
  if (!cur) throw new Error("Design not found.");
  checkItem(cur.kind, design);
  if (cur.legacy) { await createDesign(cur.kind, name, design, true); return; }
  if (API_MODE) { await api.saveDesign(id, { name, design }); await reloadDesigns(); return; }
  const next = readLocal().map((i) => (i.id === id ? { ...i, name, design } : i));
  writeLocal(next); set(next);
}
export async function deleteDesign(id: string): Promise<void> {
  const cur = cache?.find((i) => i.id === id);
  if (cur?.legacy) { if (API_MODE) await api.deleteLabelTemplate(cur.kind); else { try { const m = JSON.parse(localStorage.getItem(LEGACY) ?? "{}"); delete m[cur.kind]; localStorage.setItem(LEGACY, JSON.stringify(m)); } catch { /* ignore */ } } await reloadDesigns(); return; }
  if (API_MODE) { await api.deleteDesign(id); await reloadDesigns(); return; }
  let next = readLocal().filter((i) => i.id !== id);
  if (cur?.isDefault) { const alt = next.find((i) => i.kind === cur.kind); if (alt) next = next.map((i) => (i.id === alt.id ? { ...i, isDefault: true } : i)); }
  writeLocal(next); set(next);
}
export async function makeDefault(id: string): Promise<void> {
  const cur = cache?.find((i) => i.id === id);
  if (!cur) return;
  if (cur.legacy) return;
  if (API_MODE) { await api.defaultDesign(id); await reloadDesigns(); return; }
  const next = readLocal().map((i) => (i.kind === cur.kind ? { ...i, isDefault: i.id === id } : i));
  writeLocal(next); set(next);
}
export async function duplicateDesign(id: string): Promise<string> {
  const cur = cache?.find((i) => i.id === id);
  if (!cur) throw new Error("Design not found.");
  if (API_MODE && !cur.legacy) { const r = await api.duplicateDesign(id); await reloadDesigns(); return r.id; }
  const names = new Set(readLocal().filter((i) => i.kind === cur.kind).map((i) => i.name));
  let name = `${cur.name} (copy)`; for (let n = 2; names.has(name); n++) name = `${cur.name} (copy ${n})`;
  const design = cur.kind === "barcode_format" ? cur.design : { ...(cur.design as Design), name };
  return createDesign(cur.kind, name, design as Design);
}

/** Barcode formats saved by the company, ready to be dropped on a label. */
export const useBarcodeFormats = (): { id: string; name: string; format: BarcodeFormat }[] => useDesigns("barcode_format").designs.map((d) => ({ id: d.id, name: d.name, format: d.design as BarcodeFormat }));
export type { StoredDesign };
