/**
 * An app lock for a handheld: a PIN the person chooses, asked again after the device sat idle or the app was reopened.
 * It stops a stranger from using or reading a device that was left unlocked. It is NOT encryption: the saved copy is readable
 * by someone who takes the device apart, so full-disk encryption and the device's own screen lock still matter.
 * The PIN never leaves the device. Five wrong tries sign the person out and delete the saved copy.
 */
const KEY = "wms.pin";
const OPEN = "wms.unlocked";
export const MAX_TRIES = 5;
const ROUNDS = 150_000;

interface Entry { salt: string; hash: string; tries: number }
type Store = Record<string, Entry>;

const read = (): Store => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Store; } catch { return {}; } };
const write = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } };
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer), (x) => x.toString(16).padStart(2, "0")).join("");

async function derive(pin: string, salt: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("This browser cannot protect a PIN.");
  const key = await subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(await subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: ROUNDS, hash: "SHA-256" }, key, 256));
}

/** Why a PIN would be refused, or null when it is fine: 4 to 8 digits, not all the same, not a run like 1234. */
export function weakPin(pin: string): string | null {
  if (!/^\d{4,8}$/.test(pin)) return "Use 4 to 8 digits.";
  if (/^(\d)\1+$/.test(pin)) return "Do not repeat one digit.";
  const d = [...pin].map(Number);
  if (d.every((x, i) => i === 0 || x - d[i - 1] === 1) || d.every((x, i) => i === 0 || d[i - 1] - x === 1)) return "Do not use a run of digits.";
  return null;
}

export const hasPin = (account: string) => !!read()[account];
export async function setPin(account: string, pin: string): Promise<boolean> {
  if (weakPin(pin)) return false;
  const salt = hex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const s = read();
  s[account] = { salt, hash: await derive(pin, salt), tries: 0 };
  return write(s);
}
export const removePin = (account: string) => { const s = read(); delete s[account]; write(s); };

export type PinResult = { ok: true } | { ok: false; left: number } | { ok: false; left: 0; wiped: true };
/** Checks a PIN. Counts wrong tries on the device itself, so closing the app does not reset them. */
export async function checkPin(account: string, pin: string): Promise<PinResult> {
  const s = read(), e = s[account];
  if (!e) return { ok: false, left: 0, wiped: true };
  if (e.hash === (await derive(pin, e.salt))) { e.tries = 0; write(s); return { ok: true }; }
  e.tries += 1;
  if (e.tries >= MAX_TRIES) { delete s[account]; write(s); return { ok: false, left: 0, wiped: true }; }
  write(s);
  return { ok: false, left: MAX_TRIES - e.tries };
}

/** Whether the lock is open for this run of the app (it closes again when the browser tab or app is closed, or after idling). */
export const isOpen = () => { try { return sessionStorage.getItem(OPEN) === "1"; } catch { return false; } };
export const setOpen = (open: boolean) => { try { if (open) sessionStorage.setItem(OPEN, "1"); else sessionStorage.removeItem(OPEN); } catch { /* private mode: stays locked */ } };

/** Minutes of no use before the lock closes (default 5; NEXT_PUBLIC_LOCK_MINUTES, 0 = never). */
export const lockMinutes = (v = process.env.NEXT_PUBLIC_LOCK_MINUTES) => { const n = v === undefined || v === "" ? 5 : Number(v); return Number.isFinite(n) && n >= 0 ? n : 5; };
