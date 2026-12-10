import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-content";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-12-10");
  // Home, features and security are canonicalised to the matching pages on www.titechdigital.it, so they are not listed here.
  return ["/settori", "/contatti"].map((p) => ({ url: `${SITE_URL}${p}`, lastModified, priority: 0.7 }));
}
