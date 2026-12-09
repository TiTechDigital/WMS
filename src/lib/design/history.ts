/** Undo/redo over immutable snapshots. Consecutive edits with the same `merge` key (a drag, typing) become one step. */
export interface History<T> { past: T[]; present: T; future: T[]; mergeKey?: string }
export const newHistory = <T,>(present: T): History<T> => ({ past: [], present, future: [] });
export function commit<T>(h: History<T>, next: T, mergeKey?: string, limit = 100): History<T> {
  if (next === h.present) return h;
  if (mergeKey && h.mergeKey === mergeKey) return { ...h, present: next, future: [] };
  const past = [...h.past, h.present];
  return { past: past.length > limit ? past.slice(past.length - limit) : past, present: next, future: [], mergeKey };
}
export const undo = <T,>(h: History<T>): History<T> => h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], mergeKey: undefined } : h;
export const redo = <T,>(h: History<T>): History<T> => h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), mergeKey: undefined } : h;
export const canUndo = (h: History<unknown>) => h.past.length > 0;
export const canRedo = (h: History<unknown>) => h.future.length > 0;
