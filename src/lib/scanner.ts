/** Camera barcode scanning built on the browser's BarcodeDetector, with an injectable detector for tests. */

export interface DetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code", "itf", "data_matrix"];

interface BarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): DetectorLike;
}

export function cameraScanSupport(): { ok: true } | { ok: false; reason: string } {
  if (typeof window === "undefined") return { ok: false, reason: "Scanning is only available in the browser." };
  if (!window.isSecureContext) return { ok: false, reason: "Camera access needs a secure (https) connection." };
  if (!navigator.mediaDevices?.getUserMedia) return { ok: false, reason: "This browser cannot open the camera." };
  if (!("BarcodeDetector" in window)) return { ok: false, reason: "This browser cannot read barcodes from the camera. Use a hardware scanner or type the code." };
  return { ok: true };
}

export function createDetector(): DetectorLike {
  const Ctor = (window as unknown as { BarcodeDetector: BarcodeDetectorCtor }).BarcodeDetector;
  return new Ctor({ formats: FORMATS });
}

/** Returns a function that accepts a value only if it was not accepted within `windowMs`, so a code held in view fires once. */
export function createDeduper(windowMs = 1500) {
  const seen = new Map<string, number>();
  return (value: string, now: number) => {
    const last = seen.get(value);
    if (last !== undefined && now - last < windowMs) return false;
    seen.set(value, now);
    return true;
  };
}

/** Poll `source` for barcodes until `signal` aborts, calling `onValue` once per distinct read. */
export async function runScanLoop(opts: {
  detector: DetectorLike;
  source: CanvasImageSource;
  onValue: (value: string) => void;
  signal: AbortSignal;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}) {
  const { detector, source, onValue, signal, intervalMs = 150, now = Date.now, sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms)) } = opts;
  const accept = createDeduper();
  while (!signal.aborted) {
    try {
      const codes = await detector.detect(source);
      for (const c of codes) if (c.rawValue && accept(c.rawValue, now())) onValue(c.rawValue);
    } catch {
      /* a frame can fail while the video warms up; try the next one */
    }
    await sleep(intervalMs);
  }
}
