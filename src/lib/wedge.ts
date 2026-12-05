/**
 * A handheld scanner is a keyboard to the browser: it types the code very fast and ends with Enter. This tells that burst apart
 * from a person typing (keys arrive within a few milliseconds of each other, and there are several of them).
 */
export function createWedgeDetector(opts: { onScan: (code: string) => void; maxGapMs?: number; minLength?: number; suffix?: "Enter" | "Tab"; prefix?: string; now?: () => number }) {
  const { onScan, maxGapMs = 60, minLength = 4, suffix = "Enter", prefix = "", now = Date.now } = opts;
  let buf = "";
  let last = 0;
  return {
    /** Feed every key press. Returns true when the key belongs to a scan in progress (so the page can ignore it). */
    key(key: string): boolean {
      const t = now();
      if (t - last > maxGapMs) buf = "";
      last = t;
      if (key === suffix) {
        let code = buf;
        buf = "";
        if (prefix && code.startsWith(prefix)) code = code.slice(prefix.length);
        if (code.length >= minLength) { onScan(code); return true; }
        return false;
      }
      if (key === "Enter" || key === "Tab") { buf = ""; return false; }
      if (key.length === 1) { buf += key; return buf.length > 1; }
      return false;
    },
    reset() { buf = ""; },
  };
}

const editable = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable) && !(el instanceof HTMLInputElement && ["checkbox", "radio", "button", "submit"].includes(el.type));
export const isEditable = editable;

/**
 * Types `code` and Enter the way a scanner would. Into the given field when there is one (the field's form is submitted), otherwise
 * as key presses on the page, where the global scan listener picks them up.
 */
export function simulateScan(code: string, target: Element | null) {
  if (editable(target) && !(target as HTMLElement).isContentEditable) {
    const el = target as HTMLInputElement | HTMLTextAreaElement;
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
    set.call(el, code);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    el.form?.requestSubmit();
    return "field" as const;
  }
  for (const ch of code) document.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  return "page" as const;
}
