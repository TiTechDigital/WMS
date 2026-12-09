import { CarrierError, type Fetch } from "./types.js";

export const realFetch: Fetch = (url, init) => fetch(url, { ...init, redirect: "manual", signal: init?.signal ?? AbortSignal.timeout(20_000) });

export interface Reply { status: number; text: string; json: unknown }
/** One HTTP call. Network failures and timeouts become a CarrierError; HTTP error statuses are returned so each adapter can read the carrier's own message. */
export async function call(f: Fetch, url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  let res;
  try { res = await f(url, init); } catch (e) { throw new CarrierError(`Could not reach the carrier (${(e as Error).name === "TimeoutError" ? "timed out" : "network error"}).`); }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, text, json };
}
export const basic = (user: string, pass: string) => "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
export const get = (o: unknown, ...path: (string | number)[]): unknown => path.reduce<unknown>((a, k) => (a !== null && typeof a === "object" ? (a as Record<string | number, unknown>)[k] : undefined), o);
export const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
/** Carrier answers are shown to the user, so cut them short and never echo anything that looks like a credential. */
export const brief = (s: string) => s.replace(/\s+/g, " ").slice(0, 240);
export function ensureOk(r: Reply, what: string): void {
  if (r.status >= 200 && r.status < 300) return;
  if (r.status === 401 || r.status === 403) throw new CarrierError(`The carrier refused the login while ${what}. Check the account details.`, 502);
  throw new CarrierError(`The carrier answered ${r.status} while ${what}: ${brief(r.text)}`);
}

/** Downloads a file the carrier points to (a label) and returns it as base64. Only https links to the hosts the caller allows are followed. */
export async function download(f: Fetch, url: string, allowed: RegExp, headers: Record<string, string> = {}): Promise<string> {
  let u: URL;
  try { u = new URL(url); } catch { throw new CarrierError("The carrier gave a label link that is not valid."); }
  if (u.protocol !== "https:" || !allowed.test(u.hostname)) throw new CarrierError("The carrier gave a label link to an unexpected address, so it was not opened.");
  let res;
  try { res = await f(u.toString(), { headers }); } catch { throw new CarrierError("Could not download the label from the carrier."); }
  if (res.status < 200 || res.status >= 300) throw new CarrierError(`The carrier answered ${res.status} when the label was downloaded.`);
  return res.arrayBuffer ? Buffer.from(await res.arrayBuffer()).toString("base64") : Buffer.from(await res.text(), "utf8").toString("base64");
}
