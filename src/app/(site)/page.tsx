import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Block, Cards, CtaBand, Faq } from "@/components/site/site-shell";
import { FAQ, HIGHLIGHTS, SECTORS, SITE_URL, STEPS } from "@/lib/site-content";

const TITLE = "Stokka WMS: software di magazzino sviluppato a Novara";
const DESC = "Stokka è il WMS cloud di TiTech Digital: ricevimento, ubicazioni, picking, spedizioni, tracciabilità e palmare anche offline. Sviluppato a Novara, non rivenduto.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESC,
  alternates: { canonical: "/" },
  openGraph: { title: TITLE, description: DESC, url: SITE_URL, siteName: "Stokka WMS", locale: "it_IT", type: "website" },
};

const JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "SoftwareApplication", "@id": `${SITE_URL}/#software`, name: "Stokka WMS", applicationCategory: "BusinessApplication", operatingSystem: "Web", description: DESC, url: SITE_URL, inLanguage: "it-IT", publisher: { "@id": `${SITE_URL}/#org` } },
    { "@type": "Organization", "@id": `${SITE_URL}/#org`, name: "TiTech Digital", url: "https://www.titechdigital.it/", address: { "@type": "PostalAddress", addressLocality: "Novara", addressCountry: "IT" } },
    { "@type": "FAQPage", mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) },
  ],
};

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
      <section className="border-b border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <p className="text-xs font-medium uppercase tracking-wide text-primary-text">Software di magazzino · Novara</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">Sai cosa c&apos;è in magazzino. E dove.</h1>
          <p className="mt-5 max-w-2xl text-lg text-muted-foreground">
            Stokka è il WMS che sviluppiamo noi, a Novara: dal ricevimento alla spedizione, con il palmare che funziona anche senza rete. Non siamo rivenditori: chi ti risponde è la squadra che scrive il codice.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/contatti" className={buttonVariants({ size: "xl" })}>Richiedi una prova</Link>
            <Link href="/funzioni" className={buttonVariants({ size: "xl", variant: "secondary" })}>Scopri le funzioni</Link>
          </div>
        </div>
      </section>

      <Block title="Perché Stokka" lead="Quattro cose che trovi da subito.">
        <Cards items={HIGHLIGHTS} />
      </Block>

      <Block title="Per quali aziende" lead="Pensato per magazzini reali: distribuzione, produzione, conto terzi.">
        <Cards items={SECTORS} />
        <p className="mt-4 text-sm"><Link href="/settori" className="text-primary-text underline-offset-4 hover:underline">Vedi come lavora Stokka in ogni settore</Link></p>
      </Block>

      <Block title="Come iniziamo" lead="Un passo alla volta, senza fermare l'attività.">
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-lg border border-border bg-surface p-5 shadow-card">
              <span className="text-xs font-medium text-primary-text">0{i + 1}</span>
              <h3 className="mt-1 font-medium">{s.title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
      </Block>

      <Block title="Domande frequenti">
        <Faq items={FAQ} />
      </Block>
      <CtaBand />
    </>
  );
}
