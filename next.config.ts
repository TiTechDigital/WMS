import type { NextConfig } from "next";

// The Content-Security-Policy is set per request in src/middleware.ts (it carries a fresh nonce); the other headers are static.
const securityHeaders = [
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
