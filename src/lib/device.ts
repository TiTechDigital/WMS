/** This browser's identity as an enrolled handheld. The token is only ever held here; the server keeps a hash. */
const KEY = "wms.device";
export interface DeviceIdentity { id: string; name: string; token: string }
export function deviceIdentity(): DeviceIdentity | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "null"); return v?.id && v?.token ? v : null; } catch { return null; }
}
export function saveDevice(d: DeviceIdentity) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* storage unavailable */ } }
export function forgetDevice() { try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ } }
