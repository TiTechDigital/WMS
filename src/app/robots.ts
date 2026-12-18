import type { MetadataRoute } from "next";
import { publicUrl } from "@/lib/site-content";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/funzioni", "/settori", "/sicurezza", "/contatti"], disallow: ["/api/", "/dashboard", "/handheld", "/track/", "/portal", "/book/", "/login", "/build"] }],
    sitemap: publicUrl("/sitemap.xml"),
  };
}
