import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-content";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-12-09");
  return ["", "/funzioni", "/settori", "/sicurezza", "/contatti"].map((p) => ({ url: `${SITE_URL}${p}`, lastModified, priority: p === "" ? 1 : 0.7 }));
}
