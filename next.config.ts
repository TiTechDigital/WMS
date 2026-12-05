import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The API-mode build goes to its own folder so it never overwrites the demo build.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  devIndicators: false,
  // With API_URL set, /api/* is proxied to the backend so the session cookie stays first-party.
  async rewrites() {
    // A trailing slash in API_URL would produce "//auth/login", which the server does not know.
    const api = process.env.API_URL?.trim().replace(/\/+$/, "");
    return api ? [{ source: "/api/:path*", destination: `${api}/:path*` }] : [];
  },
};

export default nextConfig;
