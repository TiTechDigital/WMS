import { createHash, randomBytes } from "node:crypto";

export const SCOPES = [
  "products:read", "products:write", "stock:read", "orders:read", "orders:write",
  "inbound:read", "inbound:write", "shipments:read", "webhooks:manage", "edi:read", "edi:write",
] as const;
export type Scope = (typeof SCOPES)[number];

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
export const KEY_FORMAT = /^stk_(live|test)_[A-Za-z0-9_-]{43}$/;

/** A new secret. It exists in readable form only in this return value; the database keeps its hash and the first characters (the prefix) for recognition. */
export function newKey() {
  const key = `stk_live_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, 13), hash: hashKey(key) };
}
