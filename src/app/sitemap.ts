import type { MetadataRoute } from "next";
import { MARKETING_LIVE, publicUrl } from "@/lib/site-content";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-12-10");
  // Until stokkawms.com is live, home, features and security are canonicalised to www.titechdigital.it and are not listed here.
  const pages = MARKETING_LIVE ? ["/", "/funzioni", "/settori", "/sicurezza", "/contatti"] : ["/settori", "/contatti"];
  return pages.map((p) => ({ url: publicUrl(p), lastModified, priority: p === "/" ? 1 : 0.7 }));
}
