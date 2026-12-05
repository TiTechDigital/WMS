import { createHash, timingSafeEqual } from "node:crypto";
import net from "node:net";

/**
 * Trusting where a request came from, without trusting any header a caller can write.
 *
 * The web app's edge (Vercel middleware) removes every forwarding header the caller sent, then adds two of its own:
 *   x-stokka-edge       a secret that only the edge and this API know
 *   x-stokka-client-ip  the client address the platform recorded
 * The API believes the address only when the secret verifies. Anything else (a direct call to the API host, a wrong or missing
 * secret) is treated as "address unknown": the TCP peer is used and every forwarding header is ignored. No hop counting.
 *
 * EDGE_SECRETS holds one secret, or two separated by a comma while rotating (the edge sends the new one; the API accepts both).
 */
export const MIN_EDGE_SECRET_LENGTH = 32;

export function parseEdgeSecrets(raw: string | undefined): string[] {
  const list = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (list.length > 2) throw new Error("EDGE_SECRETS: at most two secrets (current and next) may be active.");
  for (const s of list) if (s.length < MIN_EDGE_SECRET_LENGTH) throw new Error(`EDGE_SECRETS: each secret needs at least ${MIN_EDGE_SECRET_LENGTH} characters.`);
  if (new Set(list).size !== list.length) throw new Error("EDGE_SECRETS: the two secrets must differ.");
  return list;
}

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time check against every active secret (no early exit, so timing does not show which one matched). */
export function edgeSecretValid(given: unknown, secrets: string[]): boolean {
  if (typeof given !== "string" || !given || !secrets.length) return false;
  const g = digest(given);
  let ok = false;
  for (const s of secrets) ok = timingSafeEqual(g, digest(s)) || ok;
  return ok;
}

export interface EdgeInfo { viaEdge: boolean; ip: string }

/** What the API should believe about a request. `peer` is the TCP address. */
export function resolveEdge(headers: Record<string, string | string[] | undefined>, peer: string, secrets: string[]): EdgeInfo {
  const h = (k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] : v; };
  if (!edgeSecretValid(h("x-stokka-edge"), secrets)) return { viaEdge: false, ip: peer };
  const claimed = (h("x-stokka-client-ip") ?? "").trim();
  return { viaEdge: true, ip: net.isIP(claimed) ? claimed : peer };
}
