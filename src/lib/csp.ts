/**
 * Content-Security-Policy for pages, built per request (see src/middleware.ts).
 *
 * script-src uses a fresh nonce for every response plus 'strict-dynamic': only scripts that carry the nonce (Next adds it to its own
 * bootstrap scripts when it reads this header) and scripts those load may run. There is no 'unsafe-inline' and no data:/https: wildcard in script-src,
 * so an injected <script> or inline handler is refused. Styles keep 'unsafe-inline' (React sets style attributes), which cannot run script.
 * Everything else is closed: no plugins, no framing, no foreign base URL or form target, no eval in production.
 * CSP_EXTRA_CONNECT_SRC (space-separated origins) adds a print agent on a fixed LAN address.
 */
export function buildCsp(nonce: string, opts: { dev?: boolean; extraConnect?: string } = {}): string {
  const dev = opts.dev ?? false;
  const connect = ["'self'", "blob:", "http://localhost:*", "https://localhost:*", "http://127.0.0.1:*", "https://127.0.0.1:*", ...(opts.extraConnect?.split(/\s+/).filter(Boolean) ?? []), ...(dev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : [])];
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** A new unpredictable value for each response. */
export function newNonce(): string {
  return btoa(crypto.randomUUID());
}
