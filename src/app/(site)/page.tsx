import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Block, CtaBand, Faq } from "@/components/site/site-shell";
import { CSA_REGISTRY, FAQ, MAIN_SITE, SECTORS, SITE_URL, STEPS } from "@/lib/site-content";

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

const FLOW = [
  ["Ricevi", "Arrivi attesi e differenze registrate subito, alla banchina."],
  ["Stocca", "Ogni articolo ha la sua ubicazione: la giacenza è sempre per scaffale."],
  ["Preleva", "Picking guidato con la scansione di ubicazione e articolo."],
  ["Spedisci", "Imballaggio, etichette, documenti e tracking per il destinatario."],
];

const GUIDES = [
  ["/blog/cos-e-un-wms-definizione-funzioni/", "Cos'è un WMS: definizione e funzioni"],
  ["/blog/serve-un-wms-se-hai-un-erp/", "Serve un WMS se hai già un ERP?"],
  ["/blog/da-excel-a-wms-quando-passare/", "Da Excel a un WMS: quando passare"],
  ["/blog/quanto-costa-un-wms-in-italia/", "Quanto costa un WMS in Italia"],
  ["/stokka/wms-novara/", "WMS a Novara: software sviluppato sul territorio"],
];

function Shot({ src, mobile, alt, w, h, priority }: { src: string; mobile: string; alt: string; w: number; h: number; priority?: boolean }) {
  return (
    <>
      <div className="mx-auto w-[250px] overflow-hidden rounded-[1.5rem] border border-border shadow-pop sm:hidden">
        <Image src={mobile} alt={alt} width={780} height={1400} priority={priority} sizes="250px" className="h-auto w-full" />
      </div>
      <Image src={src} alt={alt} width={w} height={h} priority={priority} sizes="(min-width: 1152px) 1100px, 100vw" className="hidden h-auto w-full sm:block" />
    </>
  );
}

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />

      <section className="border-b border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 sm:pt-16 lg:pt-20">
          <p className="text-sm text-muted-foreground">Software di magazzino · Novara</p>
          <h1 className="mt-3 max-w-4xl text-balance text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl">Sai cosa c&apos;è in magazzino. E dove.</h1>
          <p className="mt-5 max-w-2xl text-lg text-muted-foreground">
            Stokka è il WMS che sviluppiamo noi, a Novara: dal ricevimento alla spedizione, con il palmare che funziona anche senza rete. Chi ti risponde è la squadra che scrive il codice.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/contatti" className={buttonVariants({ size: "xl", className: "w-full sm:w-auto" })}>Richiedi una prova</Link>
            <Link href="/funzioni" className={buttonVariants({ size: "xl", variant: "secondary", className: "w-full sm:w-auto" })}>Scopri le funzioni</Link>
          </div>
          <figure className="mt-12">
            <div className="overflow-hidden rounded-t-xl border border-b-0 border-border shadow-pop">
              <video
                className="block h-auto w-full bg-surface"
                autoPlay
                muted
                loop
                playsInline
                controls
                preload="metadata"
                poster="/site/stokka-in-azione-poster.webp"
                aria-label="Stokka in azione: cruscotto, giacenze, ricevimento, prelievo guidato, ubicazioni, ordini e trasferimenti"
              >
                <source src="/site/stokka-in-azione.mp4" type="video/mp4" />
              </video>
            </div>
          </figure>
        </div>
      </section>
      <p className="mx-auto max-w-6xl px-4 pt-3 text-xs text-muted-foreground sm:px-6">Video registrato sull’app reale di Stokka, con dati dimostrativi.</p>

      <Block title="Dal camion al cliente" lead="Ogni movimento aggiorna la giacenza per ubicazione. Nessun foglio da ricopiare a fine giornata.">
        <ol className="grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          {FLOW.map(([title, text], i) => (
            <li key={title} className="border-t border-foreground pt-3">
              <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
              <h3 className="mt-1 text-lg font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ol>
      </Block>

      <section className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-8 sm:px-6 sm:py-12 lg:grid-cols-[1fr_1.5fr] lg:gap-14">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Giacenze per ubicazione, sempre aggiornate</h2>
          <p className="mt-3 text-muted-foreground">Ogni articolo, lotto e ubicazione in una tabella che puoi filtrare, ordinare ed esportare. Rettifiche con approvazione e storico di ogni movimento.</p>
          <p className="mt-4 text-sm"><Link href="/funzioni#operazioni" className="font-medium text-primary-text underline-offset-4 hover:underline">Le funzioni di magazzino</Link></p>
        </div>
        <div className="overflow-hidden rounded-lg border border-border shadow-pop">
          <Shot src="/site/giacenze.webp" mobile="/site/m-giacenze.webp" alt="La schermata delle giacenze di Stokka, con SKU, ubicazione, quantità e stato" w={1920} h={1200} />
        </div>
      </section>

      <section className="border-y border-border bg-surface">
        <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-8 sm:px-6 sm:py-12 lg:grid-cols-[auto_1fr] lg:gap-16">
          <div className="mx-auto w-[240px] overflow-hidden rounded-[1.75rem] border border-border shadow-pop sm:w-[260px]">
            <Image src="/site/palmare.webp" sizes="280px" alt="Il menu del palmare di Stokka: ricevi, stoccaggio, preleva, conteggio, sposta, cerca" width={780} height={1316} className="h-auto w-full" />
          </div>
          <div className="max-w-xl">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Il palmare lavora anche se la rete cade</h2>
            <p className="mt-3 text-muted-foreground">Ricevimento, stoccaggio, picking e conteggi con la scansione dei codici. Le operazioni restano sul dispositivo e si sincronizzano quando il collegamento torna, senza movimenti duplicati. Dopo un po&apos; di inattività il dispositivo si blocca e riparte con il PIN dell&apos;operatore.</p>
            <p className="mt-4 text-sm"><Link href="/funzioni#palmare" className="font-medium text-primary-text underline-offset-4 hover:underline">Le funzioni del palmare</Link></p>
          </div>
        </div>
      </section>

      <Block title="Per quali aziende" lead="Pensato per magazzini reali: distribuzione, produzione, conto terzi.">
        <ul className="grid gap-x-10 md:grid-cols-2">
          {SECTORS.map((s) => (
            <li key={s.title} className="border-t border-border py-4">
              <h3 className="font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm"><Link href="/settori" className="font-medium text-primary-text underline-offset-4 hover:underline">Come lavora Stokka in ogni settore</Link></p>
      </Block>

      <section className="border-y border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Come iniziamo</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">Un passo alla volta, senza fermare l&apos;attività.</p>
          <ol className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="border-t border-foreground pt-3">
                <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
                <h3 className="mt-1 font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <Block title="Guide per chi gestisce un magazzino" lead="Risposte pratiche, scritte da chi sviluppa Stokka.">
        <ul className="grid gap-x-10 md:grid-cols-2">
          {GUIDES.map(([href, label]) => (
            <li key={href} className="border-t border-border"><a href={`${MAIN_SITE}${href}`} className="block py-3 font-medium hover:text-primary-text">{label}</a></li>
          ))}
        </ul>
      </Block>

      <Block title="Chi siamo, in breve">
        <ul className="grid gap-x-10 text-sm md:grid-cols-2">
          {[
            "Sviluppato e mantenuto da TiTech Digital a Novara, non rivenduto.",
            "Servizio cloud: si usa dal browser e dal palmare, senza server da gestire.",
            "Più sedi e più aziende con un solo accesso.",
          ].map((t) => <li key={t} className="border-t border-border py-3">{t}</li>)}
          <li className="border-t border-border py-3">Scheda di Stokka nel <a href={CSA_REGISTRY} rel="noopener" className="font-medium text-primary-text underline-offset-4 hover:underline">registro CSA STAR</a>.</li>
        </ul>
      </Block>

      <Block title="Domande frequenti">
        <Faq items={FAQ} />
      </Block>
      <CtaBand />
    </>
  );
}
