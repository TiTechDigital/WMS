import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets (the TOTP seed) with AES-256-GCM. The key lives in the environment, not the database, so a database dump alone
 * does not reveal them. A ciphertext names its key by a short fingerprint, so a new key can be introduced while old rows stay readable:
 * MFA_ENCRYPTION_KEY is used to write; MFA_ENCRYPTION_KEY_PREVIOUS (comma separated) is only used to read.
 */
function parseKey(raw: string): Buffer {
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("An encryption key must be 32 bytes (64 hex characters or base64).");
  return k;
}
const fp = (k: Buffer) => createHash("sha256").update(k).digest("hex").slice(0, 8);

export interface SecretBox { encrypt(plain: string): string; decrypt(boxed: string): string }

export function createSecretBox(current: string | undefined, previous: string | undefined = ""): SecretBox | null {
  if (!current) return null;
  const write = parseKey(current);
  const keys = new Map<string, Buffer>([[fp(write), write]]);
  for (const p of previous.split(",").map((x) => x.trim()).filter(Boolean)) { const k = parseKey(p); keys.set(fp(k), k); }
  return {
    encrypt(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", write, iv);
      const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return ["v1", fp(write), iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
    },
    decrypt(boxed) {
      const [v, id, iv, tag, ct] = boxed.split(".");
      const key = keys.get(id);
      if (v !== "v1" || !key || !iv || !tag || !ct) throw new Error("secret cannot be decrypted with the configured keys");
      const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
    },
  };
}
