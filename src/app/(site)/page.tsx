import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { FlowTabs } from "@/components/site/flow-tabs";
import { CtaBand, Faq } from "@/components/site/site-shell";
import { CSA_REGISTRY, CUSTOM, FAQ, SITE_URL, STEPS } from "@/lib/site-content";

const TITLE = "Stokka WMS: software di magazzino sviluppato a Novara";
const DESC = "Stokka è il WMS cloud di TiTech Digital: ricevimento, ubicazioni, picking, spedizioni, tracciabilità e palmare anche offline. Sviluppato a Novara, non rivenduto.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESC,
  alternates: { canonical: "https://www.titechdigital.it/stokka/" },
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


const OFFLINE = [
  ["Continua a lavorare", "Ricevimento, prelievo, spostamenti e conteggi restano sul dispositivo finché la rete non torna."],
  ["Nessun doppione", "Ogni operazione ha un identificativo: se viene inviata due volte, il server la registra una volta sola."],
  ["Si blocca da solo", "Dopo un po’ di inattività il palmare si blocca e riparte con il PIN dell’operatore."],
];

const TRUST: { title: string; text: string; href: string; link: string; external?: boolean }[] = [
  { title: "Lo scriviamo noi, a Novara", text: "Stokka non è un software rivenduto. Chi risponde alle tue domande è la squadra che scrive il codice.", href: "https://www.titechdigital.it/blog/come-nasce-stokka-wms/", link: "Come nasce Stokka", external: true },
  { title: "Test automatici, visibili", text: "A ogni modifica del codice girano centinaia di test automatici. Alcuni li puoi guardare mentre lavorano, con il loro codice.", href: "https://www.titechdigital.it/stokka/prova-stokka-live/", link: "Guarda i test dal vivo", external: true },
  { title: "Sicurezza documentata", text: "Le risposte sulla sicurezza di Stokka sono pubbliche nel registro CSA STAR della Cloud Security Alliance.", href: CSA_REGISTRY, link: "Scheda nel registro CSA STAR", external: true },
  { title: "I dati restano tuoi", text: "Articoli, giacenze e movimenti si esportano quando vuoi. Le condizioni di uscita si chiariscono prima di iniziare.", href: "/sicurezza", link: "Sicurezza e dati" },
];

const H2 = "text-balance text-3xl font-semibold tracking-[-0.03em] sm:text-[2.6rem] sm:leading-[1.1]";

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />

      <section className="bg-surface">
        <div className="mx-auto max-w-6xl px-4 pb-14 pt-14 sm:px-6 sm:pb-20 sm:pt-24">
          <div className="max-w-3xl">
            <h1 className="text-balance text-[2.7rem] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-7xl">
              Ogni collo al suo posto in magazzino. Anche quando cade il Wi-Fi.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">
              Stokka è il WMS che sviluppiamo a Novara: ricevimento, ubicazioni, prelievo e spedizioni, con un palmare che continua a lavorare offline.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Link href="/contatti" className={buttonVariants({ size: "xl", className: "w-full sm:w-auto" })}>Richiedi una prova</Link>
              <a href="#come-funziona" className={buttonVariants({ size: "xl", variant: "ghost", className: "w-full sm:w-auto" })}>Come funziona <ArrowRight /></a>
            </div>
          </div>
          <div className="mt-14 overflow-hidden rounded-xl shadow-pop ring-1 ring-black/5 sm:mt-16">
            <video
              className="block h-auto w-full bg-surface"
              autoPlay muted loop playsInline controls preload="metadata"
              poster="/site/stokka-in-azione-poster.webp"
              aria-label="Stokka in azione: cruscotto, giacenze, ricevimento, prelievo guidato, ubicazioni, ordini e trasferimenti"
            >
              <source src="/site/stokka-in-azione.mp4" type="video/mp4" />
            </video>
          </div>
        </div>
      </section>

      <section id="come-funziona" className="scroll-mt-20 border-t border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <h2 className={`max-w-2xl ${H2}`}>Dal camion al cliente, un passaggio alla volta.</h2>
          <p className="mt-4 max-w-xl text-muted-foreground">Quattro momenti del magazzino, quattro schermate vere di Stokka.</p>
          <div className="mt-10"><FlowTabs /></div>
          <p className="mt-10 text-sm"><Link href="/funzioni" className="font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">Tutte le funzioni</Link></p>
        </div>
      </section>

      <section className="border-t border-border bg-surface">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1fr_auto] lg:gap-24">
          <div>
            <h2 className={`max-w-xl ${H2}`}>In fondo al capannone il segnale non arriva. Il palmare lavora lo stesso.</h2>
            <dl className="mt-10 grid gap-8 sm:grid-cols-3">
              {OFFLINE.map(([t, d]) => (
                <div key={t} className="border-t border-foreground pt-4">
                  <dt className="font-semibold">{t}</dt>
                  <dd className="mt-1.5 text-sm text-muted-foreground">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="mx-auto w-[240px] overflow-hidden rounded-[1.75rem] shadow-pop ring-1 ring-black/5 sm:w-[260px]">
            <Image src="/site/palmare.webp" sizes="260px" alt="Il menu del palmare di Stokka: ricevi, stoccaggio, preleva, conteggio, sposta, cerca" width={780} height={1316} className="h-auto w-full" />
          </div>
        </div>
      </section>

      <section className="border-t border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <h2 className={`max-w-2xl ${H2}`}>Perché puoi fidarti di un WMS che non conosci ancora.</h2>
          <ul className="mt-12 grid gap-x-12 gap-y-10 sm:grid-cols-2">
            {TRUST.map((t) => (
              <li key={t.title}>
                <h3 className="text-lg font-semibold tracking-tight">{t.title}</h3>
                <p className="mt-2 text-muted-foreground">{t.text}</p>
                {t.external
                  ? <a href={t.href} rel="noopener" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">{t.link} <ArrowRight className="size-3.5" /></a>
                  : <Link href={t.href} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">{t.link} <ArrowRight className="size-3.5" /></Link>}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="border-t border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <h2 className={`max-w-3xl ${H2}`}>Già su misura. E, se serve, ancora di più.</h2>
          <p className="mt-4 max-w-2xl text-muted-foreground">Stokka non è un WMS generico: lo costruiamo noi e cresce con i bisogni dei clienti, dalla piccola impresa alla realtà con più sedi. Se ti serve qualcosa di più particolare, lo aggiungiamo sopra Stokka o anche oltre.</p>
          <ul className="mt-12 grid gap-x-12 gap-y-10 sm:grid-cols-2">
            {CUSTOM.map((c) => (
              <li key={c.title}>
                <h3 className="text-lg font-semibold tracking-tight">{c.title}</h3>
                <p className="mt-2 text-muted-foreground">{c.text}</p>
              </li>
            ))}
          </ul>
          <Link href="/contatti" className="mt-10 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">Raccontaci cosa ti serve <ArrowRight className="size-3.5" /></Link>
        </div>
      </section>

      <section className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1fr_1.4fr] lg:gap-20">
          <div>
            <h2 className={H2}>Si parte senza fermare il magazzino.</h2>
            <p className="mt-4 text-muted-foreground">Prima un flusso, poi il successivo. Nessun “big bang” di un fine settimana.</p>
          </div>
          <ol className="divide-y divide-border border-y border-border">
            {STEPS.map((s, i) => (
              <li key={s.title} className="grid grid-cols-[2rem_1fr] gap-x-4 py-5">
                <span className="font-mono text-sm text-muted-foreground">0{i + 1}</span>
                <div>
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1fr_1.4fr] lg:gap-20">
          <div>
            <h2 className={H2}>Domande frequenti</h2>
            <p className="mt-4 text-muted-foreground">Ogni risposta rimanda alla guida che la approfondisce.</p>
          </div>
          <Faq items={FAQ} />
        </div>
      </section>

      <CtaBand />
    </>
  );
}
