/** One-time codes (RFC 6238) for the TiTech Authenticator page. Runs in the browser with WebCrypto; secrets never leave the device. */
export type Algorithm = "SHA-1" | "SHA-256" | "SHA-512";
export interface Account { id: string; issuer: string; name: string; secret: string; algorithm: Algorithm; digits: number; period: number }
export type NewAccount = Omit<Account, "id">;

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Decode(input: string): Uint8Array {
  const clean = input.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!clean) throw new Error("The setup key is empty.");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("That is not a valid setup key. It only uses the letters A-Z and the digits 2-7.");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  if (out.length < 10) throw new Error("That setup key is too short.");
  return new Uint8Array(out);
}

const ALGOS: Record<string, Algorithm> = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

/** Accepts an otpauth://totp/... link (what a QR code holds) or a bare setup key. Throws a message fit to show the user. */
export function parseSetup(text: string, fallbackName = ""): NewAccount {
  const raw = text.trim();
  if (!raw) throw new Error("Paste the setup key or the otpauth link first.");
  if (!/^otpauth:/i.test(raw)) {
    base32Decode(raw);
    return { issuer: "", name: fallbackName.trim() || "Account", secret: raw.replace(/[\s-]/g, "").toUpperCase(), algorithm: "SHA-1", digits: 6, period: 30 };
  }
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("That link is not valid."); }
  if (url.hostname.toLowerCase() !== "totp") throw new Error("Only time-based codes (totp) are supported.");
  const secret = (url.searchParams.get("secret") ?? "").replace(/[\s-]/g, "").toUpperCase();
  base32Decode(secret);
  const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const [labelIssuer, labelName] = label.includes(":") ? [label.slice(0, label.indexOf(":")), label.slice(label.indexOf(":") + 1)] : ["", label];
  const algorithm = ALGOS[(url.searchParams.get("algorithm") ?? "SHA1").toUpperCase()];
  if (!algorithm) throw new Error("That code uses an algorithm this app does not support.");
  const digits = Number(url.searchParams.get("digits") ?? 6);
  const period = Number(url.searchParams.get("period") ?? 30);
  if (![6, 7, 8].includes(digits)) throw new Error("Unsupported code length.");
  if (!Number.isInteger(period) || period < 10 || period > 120) throw new Error("Unsupported code period.");
  return { issuer: (url.searchParams.get("issuer") ?? labelIssuer).trim(), name: (labelName || fallbackName).trim().trim() || "Account", secret, algorithm, digits, period };
}

export async function codeAt(a: Pick<Account, "secret" | "algorithm" | "digits" | "period">, ms: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", base32Decode(a.secret) as BufferSource, { name: "HMAC", hash: a.algorithm }, false, ["sign"]);
  const counter = Math.floor(ms / 1000 / a.period);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setBigUint64(0, BigInt(counter));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** a.digits).padStart(a.digits, "0");
}

export const secondsLeft = (period: number, ms: number) => period - (Math.floor(ms / 1000) % period);

export function groupCode(code: string): string {
  const h = Math.ceil(code.length / 2);
  return `${code.slice(0, h)} ${code.slice(h)}`;
}
