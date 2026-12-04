import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// scrypt (memory-hard, built into Node). Parameters are stored with each hash so they can be raised later.
const N = process.env.NODE_ENV === "test" ? 2 ** 12 : 2 ** 15;
const R = 8, P = 1, KEYLEN = 64;

const derive = (password: string, salt: Buffer, n: number, r: number, p: number) =>
  new Promise<Buffer>((res, rej) => scrypt(password.normalize("NFKC"), salt, KEYLEN, { N: n, r, p, maxmem: 256 * n * r }, (e, k) => (e ? rej(e) : res(k))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** A hash to compare against when the account does not exist, so response time does not reveal which emails are registered. */
export const DUMMY_HASH = hashPassword("not-a-real-password");

export const MIN_PASSWORD_LENGTH = 10;
