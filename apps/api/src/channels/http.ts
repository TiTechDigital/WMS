import { ChannelError, type Fetch } from "./types.js";
export { basic, get, str, arr } from "../carriers/http.js";

export interface Reply { status: number; text: string; json: unknown }
export async function call(f: Fetch, url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  let res;
  try { res = await f(url, init); } catch (e) { throw new ChannelError(`Could not reach the shop (${(e as Error).name === "TimeoutError" ? "timed out" : "network error"}).`); }
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, text, json };
}
const brief = (s: string) => s.replace(/\s+/g, " ").slice(0, 240);
export function ensureOk(r: Reply, what: string): void {
  if (r.status >= 200 && r.status < 300) return;
  if (r.status === 401 || r.status === 403) throw new ChannelError(`The shop refused the login while ${what}. Check the keys and what they are allowed to do.`);
  if (r.status === 429) throw new ChannelError(`The shop asked us to slow down while ${what}. It will be tried again later.`);
  throw new ChannelError(`The shop answered ${r.status} while ${what}: ${brief(r.text)}`);
}
export const needFields = (config: Record<string, unknown>, credentials: Record<string, string>, cfg: string[], cred: string[]) => {
  for (const k of cfg) if (!String(config[k] ?? "").trim()) throw new ChannelError(`Missing ${k}.`, 422);
  for (const k of cred) if (!credentials[k]?.trim()) throw new ChannelError(`Missing ${k}.`, 422);
};
export const chunk = <T,>(a: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
export const form = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
