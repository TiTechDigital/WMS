/** This browser's identity as an enrolled handheld. The token is only ever held here; the server keeps a hash. */
const KEY = "wms.device";
export interface DeviceIdentity { id: string; name: string; token: string }
export function deviceIdentity(): DeviceIdentity | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "null"); return v?.id && v?.token ? v : null; } catch { return null; }
}
export function saveDevice(d: DeviceIdentity) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* storage unavailable */ } }
export function forgetDevice() { try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ } }

/** What this device can say about itself: battery, charging, connection. Anything the browser does not offer is simply left out. */
export async function collectHealth(): Promise<{ battery?: number; charging?: boolean; network?: string; version: string; online: boolean }> {
  const out: { battery?: number; charging?: boolean; network?: string; version: string; online: boolean } = { version: "web", online: typeof navigator === "undefined" ? true : navigator.onLine };
  try {
    const nav = navigator as unknown as { getBattery?: () => Promise<{ level: number; charging: boolean }>; connection?: { effectiveType?: string } };
    const b = await nav.getBattery?.();
    if (b) { out.battery = Math.round(b.level * 100); out.charging = b.charging; }
    if (nav.connection?.effectiveType) out.network = nav.connection.effectiveType.slice(0, 20);
  } catch { /* not offered here */ }
  return out;
}
