/** How this site's scanners talk. Scanner models differ: some end a scan with Tab, some add a prefix, and they type at different speeds. */
export interface ScannerConfig {
  /** The key that ends a scan. */
  suffix: "Enter" | "Tab";
  /** Characters the scanner sends before the code, which are dropped. */
  prefix: string;
  /** Longest gap between two keys of one scan, in ms. A slower scanner needs a bigger number. */
  maxGapMs: number;
  /** Shortest text that counts as a scan. */
  minLength: number;
}
export const DEFAULT_SCANNER: ScannerConfig = { suffix: "Enter", prefix: "", maxGapMs: 60, minLength: 4 };
const KEY = "wms.scanner";
export function scannerConfig(): ScannerConfig {
  try { return { ...DEFAULT_SCANNER, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<ScannerConfig>) }; } catch { return DEFAULT_SCANNER; }
}
export function setScannerConfig(c: Partial<ScannerConfig>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...scannerConfig(), ...c })); } catch { /* storage unavailable */ }
}
