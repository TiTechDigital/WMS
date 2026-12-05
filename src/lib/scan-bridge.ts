import { simulateScan } from "./wedge";

/** What a scan from a native wrapper may look like: printable text of a sensible length. Anything else is dropped. */
export function cleanNativeScan(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, (c) => (c === "\u001d" ? c : "")).trim();
  return code.length >= 1 && code.length <= 300 ? code : null;
}

/**
 * Hands a scan that arrived through a native Android wrapper (Zebra DataWedge or Honeywell intent output) to the screen in
 * front of the person, the same way a keyboard-wedge scan would arrive: into the scan box when there is one.
 */
export function deliverNativeScan(raw: unknown, doc: Document = document): boolean {
  const code = cleanNativeScan(raw);
  if (!code) return false;
  const box = doc.querySelector("#hh-scan") ?? doc.activeElement;
  simulateScan(code, box);
  return true;
}

export interface NativeScanApi { scan: (code: string) => boolean }
declare global { interface Window { StokkaScan?: NativeScanApi } }

/** Installs `window.StokkaScan.scan(code)` and a `stokka:scan` event for wrappers that prefer events. Returns an undo function. */
export function installScanBridge(win: Window = window): () => void {
  const api: NativeScanApi = { scan: (code) => deliverNativeScan(code, win.document) };
  win.StokkaScan = api;
  const onEvent = (e: Event) => { deliverNativeScan((e as CustomEvent<{ code?: string }>).detail?.code, win.document); };
  win.addEventListener("stokka:scan", onEvent);
  return () => { if (win.StokkaScan === api) delete win.StokkaScan; win.removeEventListener("stokka:scan", onEvent); };
}
