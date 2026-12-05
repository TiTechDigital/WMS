/**
 * Label printing. A web page cannot open a raw connection to a printer, so there are three ways out:
 *  - "browser-print": Zebra Browser Print, a small agent on the PC or handheld that listens on localhost and talks to the printer;
 *  - "server": the Stokka server sends the label to a registered network printer (only when the server can reach that LAN);
 *  - "download": a .zpl file to send by hand. It is also the fallback when the others fail, so a label is never lost.
 */
export type PrintMode = "download" | "browser-print" | "server";
export interface PrintConfig { mode: PrintMode; agentUrl: string; printerId?: string }
export const DEFAULT_PRINT: PrintConfig = { mode: "download", agentUrl: "http://localhost:9100" };
const KEY = "wms.print";

export function printConfig(): PrintConfig {
  try { return { ...DEFAULT_PRINT, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<PrintConfig>) }; } catch { return DEFAULT_PRINT; }
}
export function setPrintConfig(c: Partial<PrintConfig>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...printConfig(), ...c })); } catch { /* storage unavailable */ }
}

export interface PrintResult { ok: boolean; via: PrintMode; error?: string; queued?: boolean }

export function downloadZpl(filename: string, zpl: string) {
  const url = URL.createObjectURL(new Blob([zpl], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function viaBrowserPrint(zpl: string, cfg: PrintConfig): Promise<void> {
  const base = cfg.agentUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/default?type=printer`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error("Browser Print has no default printer.");
  const device = await res.json();
  if (!device?.uid) throw new Error("Browser Print has no default printer.");
  const w = await fetch(`${base}/write`, { method: "POST", body: JSON.stringify({ device, data: zpl }), signal: AbortSignal.timeout(8000) });
  if (!w.ok) throw new Error(`The printer agent answered ${w.status}.`);
}

/** Sends `zpl` to the configured printer; falls back to a download if that fails. `serverPrint` is supplied by the caller in API mode. */
export async function printZpl(zpl: string, filename: string, serverPrint?: (printerId: string, zpl: string) => Promise<{ queued?: boolean } | void>): Promise<PrintResult> {
  const cfg = printConfig();
  try {
    if (cfg.mode === "browser-print") { await viaBrowserPrint(zpl, cfg); return { ok: true, via: "browser-print" }; }
    if (cfg.mode === "server") {
      if (!cfg.printerId || !serverPrint) throw new Error("No network printer is chosen.");
      const r = await serverPrint(cfg.printerId, zpl);
      return { ok: true, via: "server", queued: !!(r && r.queued) };
    }
  } catch (e) {
    downloadZpl(filename, zpl);
    return { ok: false, via: "download", error: (e as Error).message };
  }
  downloadZpl(filename, zpl);
  return { ok: true, via: "download" };
}
