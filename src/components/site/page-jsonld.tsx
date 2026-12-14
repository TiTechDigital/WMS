import { SITE_URL } from "@/lib/site-content";

/** Breadcrumb and page data for the public pages (the home page carries its own, richer graph). */
export function PageJsonLd({ path, name, description }: { path: string; name: string; description: string }) {
  const url = `${SITE_URL}${path}`;
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Stokka WMS", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name, item: url },
        ],
      },
      { "@type": "WebPage", "@id": `${url}#webpage`, url, name, description, inLanguage: "it-IT", breadcrumb: { "@id": `${url}#breadcrumb` }, publisher: { "@id": `${SITE_URL}/#org` } },
    ],
  };
  // "<" is escaped so the data can never close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
