"use client";
import * as React from "react";
import {
  addElement, alignElements, canRedo, canUndo, clampToPage, commit, distributeElements, duplicateElements, makeElement, moveElements, newHistory, redo, removeElements, reorder, rotateElements, setPositions, undo, updateElements,
  type AddOptions, type AlignTo, type Design, type DesignElement, type ElementType, type History, type Order,
} from "@/lib/design";

/** The state of one design being edited: the design with its undo history, what is selected and what was copied. */
export function useEditor(initial: Design) {
  const [h, setH] = React.useState<History<Design>>(() => newHistory(initial));
  const [sel, setSel] = React.useState<string[]>([]);
  const clip = React.useRef<DesignElement[]>([]);
  const saved = React.useRef(initial);
  const design = h.present;

  const set = React.useCallback((next: Design, mergeKey?: string) => setH((cur) => commit(cur, next, mergeKey)), []);
  const reset = React.useCallback((d: Design) => { saved.current = d; setH(newHistory(d)); setSel([]); }, []);
  const markSaved = React.useCallback(() => { saved.current = design; setH((c) => ({ ...c })); }, [design]);

  const actions = React.useMemo(() => ({
    add(type: ElementType, o?: AddOptions) {
      const el = makeElement(design, type, o);
      const next = addElement(design, el);
      if (next === design) return null;
      set(next); setSel([el.id]); return el.id;
    },
    patch(ids: string[], p: Partial<DesignElement>, mergeKey?: string) { set(updateElements(design, ids, p), mergeKey); },
    remove(ids: string[]) { set(removeElements(design, ids)); setSel((s) => s.filter((i) => !ids.includes(i))); },
    duplicate(ids: string[]) { const r = duplicateElements(design, design.elements.filter((e) => ids.includes(e.id))); set(r.design); setSel(r.ids); },
    copy(ids: string[]) { clip.current = structuredClone(design.elements.filter((e) => ids.includes(e.id))); },
    paste() { if (!clip.current.length) return; const r = duplicateElements(design, clip.current, 4); set(r.design); setSel(r.ids); clip.current = structuredClone(r.design.elements.filter((e) => r.ids.includes(e.id))); },
    nudge(ids: string[], dx: number, dy: number) { set(moveElements(design, ids, dx, dy), `nudge:${ids.join(",")}`); },
    rotate(ids: string[], by: 90 | -90) { set(rotateElements(design, ids, by)); },
    order(ids: string[], how: Order) { set(reorder(design, ids, how)); },
    align(ids: string[], to: AlignTo) { const els = design.elements.filter((e) => ids.includes(e.id)); set(setPositions(design, alignElements(els, to, design.page))); },
    distribute(ids: string[], axis: "h" | "v") { const els = design.elements.filter((e) => ids.includes(e.id)); set(setPositions(design, distributeElements(els, axis))); },
    page(next: Design, mergeKey?: string) { set(clampToPage(next), mergeKey); },
    replace(d: Design) { set(d); setSel([]); },
  }), [design, set]);

  return {
    design, sel, setSel, set, reset, markSaved, actions,
    undo: () => setH(undo), redo: () => setH(redo), canUndo: canUndo(h), canRedo: canRedo(h),
    dirty: JSON.stringify(design) !== JSON.stringify(saved.current), hasClip: () => clip.current.length > 0,
  };
}
export type Editor = ReturnType<typeof useEditor>;
