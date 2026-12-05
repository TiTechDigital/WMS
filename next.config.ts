import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/**
 * Content-Security-Policy, built from what the app actually loads: its own scripts, styles, fonts (bundled by geist), same-origin API calls
 * (/api is proxied to the backend), images from itself / data: / blob: (camera frames, label preview), a service worker, and Zebra Browser Print
 * on the device itself (localhost). Anything else is refused. CSP_EXTRA_CONNECT_SRC (space-separated origins, set at build time) adds a
 * print agent on a fixed LAN address.
 *
 * script-src keeps 'unsafe-inline': Next's static pages carry small inline bootstrap scripts, and a per-request nonce would force every page to
 * render dynamically. This weakens protection against injected scripts; it is a known trade-off, documented in security/phase-2-immediate-fixes.md.
 * Everything else is closed: no plugins, no framing, no foreign base URL or form target, no eval in production.
 */
const connect = ["'self'", "http://localhost:*", "https://localhost:*", "http://127.0.0.1:*", "https://127.0.0.1:*", ...(process.env.CSP_EXTRA_CONNECT_SRC?.split(/\s+/).filter(Boolean) ?? []), ...(dev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : [])];
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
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

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Camera (barcode scanning) and microphone (voice picking) only for the app itself; nothing else is used.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), hid=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The API-mode build goes to its own folder so it never overwrites the demo build.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  devIndicators: false,
  // Identifies this build, so a handheld left open can tell that a newer one has been deployed.
  env: { NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_BUILD_ID ?? "local" },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // With API_URL set, /api/* is proxied to the backend so the session cookie stays first-party.
  async rewrites() {
    // A trailing slash in API_URL would produce "//auth/login", which the server does not know.
    const api = process.env.API_URL?.trim().replace(/\/+$/, "");
    return api ? [{ source: "/api/:path*", destination: `${api}/:path*` }] : [];
  },
};

export default nextConfig;
