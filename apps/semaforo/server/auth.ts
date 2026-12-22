import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Store } from "./db.ts";

const MINUTE = 60_000;
export const SESSION_HOURS = 12;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** The ERP signs every call with the shared key. The time is part of the signature, so an old call cannot be sent again later. */
export const sign = (key: string, time: string, method: string, path: string, body: string) =>
  createHmac("sha256", key).update(`${time}\n${method}\n${path}\n${body}`).digest("hex");

export const signatureLooksRight = (time: unknown, signature: unknown, now = Date.now()): boolean =>
  typeof time === "string" && typeof signature === "string" && /^\d{13}$/.test(time) && /^[0-9a-f]{64}$/.test(signature) && Math.abs(now - Number(time)) <= 5 * MINUTE;

export function signedByErp(key: string, h: { time?: unknown; signature?: unknown }, method: string, path: string, body: string, now = Date.now()): boolean {
  if (!signatureLooksRight(h.time, h.signature, now)) return false;
  return timingSafeEqual(Buffer.from(sign(key, h.time as string, method, path, body), "hex"), Buffer.from(h.signature as string, "hex"));
}

/** A link that opens the page once, within a minute. Only its fingerprint is stored. */
export function createLink(store: Store, name: string, now = Date.now()): string {
  const token = randomBytes(32).toString("base64url");
  store.db.prepare("DELETE FROM links WHERE expires<?").run(now);
  store.db.prepare("INSERT INTO links VALUES (?,?,?)").run(hash(token), name, now + MINUTE);
  return token;
}
export function redeemLink(store: Store, token: string, now = Date.now()): string | null {
  const row = store.db.prepare("DELETE FROM links WHERE hash=? RETURNING name, expires").get(hash(token)) as { name: string; expires: number } | undefined;
  if (!row || row.expires < now) return null;
  const session = randomBytes(32).toString("base64url");
  store.db.prepare("DELETE FROM sessions WHERE expires<?").run(now);
  store.db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(hash(session), row.name, now + SESSION_HOURS * 60 * MINUTE);
  return session;
}
export function whoIs(store: Store, session: string | undefined, now = Date.now()): string | null {
  if (!session) return null;
  const row = store.db.prepare("SELECT name FROM sessions WHERE hash=? AND expires>?").get(hash(session), now) as { name: string } | undefined;
  return row?.name ?? null;
}
export const endSession = (store: Store, session: string | undefined) => { if (session) store.db.prepare("DELETE FROM sessions WHERE hash=?").run(hash(session)); };
