import net from "node:net";

/**
 * Where this server may open raw TCP connections on a customer's behalf (label printers).
 * Printers are stored as dotted-decimal IPv4 literals only. Host names are refused on purpose: a name can resolve to something else
 * between the check and the connection (DNS rebinding), or to a cloud metadata address. There is no HTTP here, so no redirects to follow.
 */

/** "192.168.1.5" yes; "010.1.1.1" (read as octal 8.1.1.1 by some resolvers), "1.2.3", "0x7f.1", "::1", names: no. */
export function canonicalIPv4(host: string): [number, number, number, number] | null {
  if (!net.isIPv4(host) || !/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(host)) return null;
  const p = host.split(".").map(Number);
  return p.every((n) => n <= 255) ? (p as [number, number, number, number]) : null;
}

/** RFC 1918 only. Loopback, link-local (169.254.x.x, which includes cloud metadata), CGNAT, multicast and everything public are refused. */
export function isPrivateHost(host: string): boolean {
  const p = canonicalIPv4(host);
  if (!p) return false;
  const [a, b] = p;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

const toInt = (p: number[]) => ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;

export function parseCidr(c: string): { base: number; mask: number } | null {
  const m = /^([0-9.]+)\/(\d{1,2})$/.exec(c.trim());
  const ip = m && canonicalIPv4(m[1]);
  const bits = m ? Number(m[2]) : -1;
  if (!ip || bits < 8 || bits > 32) return null; // nothing wider than a /8: an allow-list that covers a continent is no list
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return { base: (toInt(ip) & mask) >>> 0, mask };
}

export interface PrintPolicy {
  /** May this server connect to a printer itself? Off in production unless explicitly switched on. */
  serverPrinting: boolean;
  /** Printer addresses the server may reach, when serverPrinting is on. Empty only outside production. */
  cidrs: string[];
  ports: number[];
}

export function resolvePrintPolicy(env: Record<string, string | undefined>): PrintPolicy {
  const production = env.NODE_ENV === "production";
  const enabled = env.ALLOW_SERVER_PRINTING === undefined ? !production : env.ALLOW_SERVER_PRINTING === "1";
  const cidrs = (env.SERVER_PRINTER_CIDRS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  for (const c of cidrs) if (!parseCidr(c)) throw new Error(`SERVER_PRINTER_CIDRS: "${c}" is not an IPv4 range like 192.168.50.0/24 (no wider than /8).`);
  if (enabled && production && !cidrs.length) throw new Error("ALLOW_SERVER_PRINTING=1 in production also needs SERVER_PRINTER_CIDRS (the printer network, e.g. 192.168.50.0/24).");
  const ports = (env.SERVER_PRINTER_PORTS ?? "9100,6101").split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0 && n < 65536);
  return { serverPrinting: enabled, cidrs, ports };
}

/** Everything that must hold before the server opens a connection for a printer. Returns the reason it must not, or null. */
export function refuseServerPrint(policy: PrintPolicy, host: string, port: number): string | null {
  if (!policy.serverPrinting) return "server_printing_disabled";
  if (!isPrivateHost(host)) return "bad_host";
  if (!policy.ports.includes(port)) return "bad_port";
  if (policy.cidrs.length) {
    const ip = toInt(canonicalIPv4(host)!);
    if (!policy.cidrs.some((c) => { const r = parseCidr(c)!; return (ip & r.mask) >>> 0 === r.base; })) return "outside_printer_network";
  }
  return null;
}
