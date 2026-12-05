import { createHmac, randomBytes } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;
export const DIGITS = 6;

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("bad base32");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** A fresh 160-bit secret, as the base32 text authenticator apps expect. */
export const newSecret = () => base32Encode(randomBytes(20));

/** RFC 4226 HOTP with HMAC-SHA1 (the algorithm every authenticator app supports). */
export function hotp(secret: Buffer, counter: number, digits = DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

export const counterAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);
export const totp = (base32: string, ms: number) => hotp(base32Decode(base32), counterAt(ms));

/**
 * Checks a code against the current step and one step either side (clock drift). Returns the step that matched, which the caller must
 * store: a step at or below the last accepted one is refused, so a code (even one just seen over the shoulder) works once.
 */
export function verifyTotp(base32: string, code: string, ms: number, lastCounter: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = base32Decode(base32);
  const now = counterAt(ms);
  let hit: number | null = null;
  for (const c of [now - 1, now, now + 1]) { // no early exit: the time taken does not say which step matched
    if (safeEq(hotp(key, c), code) && c > lastCounter && (hit === null || c > hit)) hit = c;
  }
  return hit;
}

const safeEq = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };

export const otpauthUri = (account: string, issuer: string, secret: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
