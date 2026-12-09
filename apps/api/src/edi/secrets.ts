import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "../config.js";
import { HttpError } from "../errors.js";

const key = (): Buffer => {
  const raw = config.ediSecretKey;
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (k.length !== 32) throw new HttpError(422, "secrets_key_missing", "EDI passwords and keys can only be stored once the server has EDI_SECRET_KEY (32 bytes, hex or base64).");
  return k;
};

/** Encrypts a small JSON object (passwords, private keys) for storage. AES-256-GCM, random nonce, authenticated. */
export function sealSecrets(value: Record<string, string>): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}
export function openSecrets(sealed: string | null): Record<string, string> {
  if (!sealed) return {};
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new HttpError(500, "secrets_corrupt", "Stored credentials are unreadable.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  try { return JSON.parse(Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8")); }
  catch { throw new HttpError(422, "secrets_unreadable", "Stored credentials cannot be read with the current EDI_SECRET_KEY."); }
}
