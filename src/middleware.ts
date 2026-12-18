import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, newNonce } from "@/lib/csp";
import { hostRedirect, pageLang } from "@/lib/site-content";

/**
 * The only door to the API. Every /api request passes here before Next forwards it to the backend (see `rewrites` in next.config.ts).
 *
 *  1. Every forwarding header the caller sent is removed, so nothing a browser or script writes can reach the API.
 *  2. The client address the platform recorded is added as x-stokka-client-ip, together with the secret x-stokka-edge, which proves to the API
 *     that this request really came through here. The secret is EDGE_SECRET (server-side only; never NEXT_PUBLIC_*, never sent to a browser).
 *
 * On Vercel the platform overwrites x-forwarded-for / x-real-ip / x-vercel-forwarded-for with the real client address before any code runs.
 * That is Vercel's documented behaviour and it is what makes the address trustworthy here; it is not true on a host that passes those headers through.
 * With no EDGE_SECRET the headers are still stripped and the API falls back to the connection address (rate limits then share one bucket).
 */
const STRIP = ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "forwarded", "x-real-ip", "true-client-ip", "cf-connecting-ip", "x-client-ip", "x-cluster-client-ip", "x-stokka-client-ip", "x-stokka-edge", "x-vercel-forwarded-for", "x-vercel-ip-country"];

/**
 * `onVercel` must be true only where the platform itself writes those headers (the VERCEL variable is set by Vercel). Anywhere else
 * (a local server, another host) the headers are whatever the caller sent, so no address is passed on and the API uses the connection address.
 */
export function edgeHeaders(incoming: Headers, secret: string | undefined, onVercel = false): Headers {
  const platformIp = onVercel ? (incoming.get("x-vercel-forwarded-for") ?? incoming.get("x-real-ip") ?? incoming.get("x-forwarded-for") ?? "").split(",")[0].trim() : "";
  const out = new Headers(incoming);
  for (const h of STRIP) out.delete(h);
  if (secret) {
    out.set("x-stokka-edge", secret); // proves the request passed through here, even where the platform gives no address (local runs)
    if (platformIp) out.set("x-stokka-client-ip", platformIp);
  }
  return out;
}

/** Paths that are forwarded to the API: /api/* and the Claude connector's doors (never the /oauth/authorize page, which is a normal page). */
export function isApiPath(path: string): boolean {
  return path.startsWith("/api/") || path === "/mcp" || ["/oauth/token", "/oauth/register", "/oauth/revoke"].includes(path) || path.startsWith("/.well-known/oauth-");
}

export function middleware(req: NextRequest) {
  // stokkawms.com shows the commercial pages; the app, the sign-in and the MCP connector stay on wms.titechdigital.it.
  const moved = hostRedirect(req.headers.get("host") ?? "", req.nextUrl.pathname, req.nextUrl.search);
  if (moved) return NextResponse.redirect(moved, 308);
  if (isApiPath(req.nextUrl.pathname)) {
    // EDGE_SECRET may hold the current secret; during a rotation EDGE_SECRET_NEXT is sent instead once the API accepts both.
    const secret = process.env.EDGE_SECRET_NEXT || process.env.EDGE_SECRET;
    return NextResponse.next({ request: { headers: edgeHeaders(req.headers, secret, Boolean(process.env.VERCEL)) } });
  }
  // Pages and files: a fresh nonce per response. Next reads the policy from the REQUEST header to put the nonce on its own inline scripts.
  const nonce = newNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV !== "production", extraConnect: process.env.CSP_EXTRA_CONNECT_SRC });
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("x-page-lang", pageLang(req.nextUrl.pathname));
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

// Everything except Next's own static files and image optimiser (those are not documents and carry no scripts).
export const config = { matcher: ["/api/:path*", "/((?!_next/static|_next/image).*)"] };
