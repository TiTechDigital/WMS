import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Block, CtaBand, Faq } from "@/components/site/site-shell";
import { PhoneMock, ProductMock } from "@/components/site/home-visuals";
import { ArrowRight, Boxes, Building2, Check, CloudOff, Code2, Factory, MapPin, Network, PackageOpen, ScanLine, ShieldCheck, Store, Truck, Warehouse } from "lucide-react";
import { CSA_REGISTRY, FAQ, SECTORS, SITE_URL, STEPS } from "@/lib/site-content";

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

const FLOW = [
  { icon: PackageOpen, title: "Ricevi", text: "Arrivi attesi e differenze registrate subito, alla banchina." },
  { icon: MapPin, title: "Stocca", text: "Ogni articolo ha la sua ubicazione: la giacenza è sempre per scaffale." },
  { icon: ScanLine, title: "Preleva", text: "Picking guidato con la scansione di ubicazione e articolo." },
  { icon: Truck, title: "Spedisci", text: "Imballaggio, etichette, documenti e tracking per il destinatario." },
];

const FACTS = [
  { icon: Code2, text: "Sviluppato a Novara, non rivenduto" },
  { icon: Warehouse, text: "Cloud: nessun server da gestire" },
  { icon: CloudOff, text: "Il palmare lavora anche offline" },
  { icon: ShieldCheck, text: "Presente nel registro CSA STAR", href: CSA_REGISTRY },
];

const SECTOR_ICONS = [Boxes, Factory, Warehouse, Store, Building2];

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />

      {/* Hero */}
      <section className="relative overflow-hidden bg-sidebar text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_85%_-10%,hsl(221_83%_53%/0.45),transparent),radial-gradient(40rem_24rem_at_-10%_110%,hsl(221_83%_53%/0.25),transparent)]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-[1.05fr_1fr] lg:gap-8 lg:py-24">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/80">
              <span className="size-1.5 rounded-full bg-success" /> Software di magazzino · Novara
            </p>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
              Sai cosa c&apos;è in magazzino. <span className="text-[hsl(214_95%_75%)]">E dove.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base text-white/75 sm:text-lg">
              Stokka è il WMS che sviluppiamo noi, a Novara: dal ricevimento alla spedizione, con il palmare che funziona anche senza rete. Chi ti risponde è la squadra che scrive il codice.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/contatti" className={buttonVariants({ size: "xl", className: "w-full sm:w-auto" })}>Richiedi una prova <ArrowRight /></Link>
              <Link href="/funzioni" className={buttonVariants({ size: "xl", variant: "secondary", className: "w-full border-white/20 bg-white/10 text-white hover:bg-white/15 sm:w-auto" })}>Scopri le funzioni</Link>
            </div>
          </div>
          <div className="relative pb-2 sm:pb-40 lg:pb-44">
            <ProductMock className="lg:ml-2 lg:mr-24" />
            <div className="absolute bottom-0 right-2 hidden w-[170px] sm:block">
              <PhoneMock className="w-full" />
            </div>
          </div>
        </div>
        <p className="relative mx-auto max-w-6xl px-4 pb-4 text-2xs text-white/45 sm:px-6">Schermate di esempio con dati dimostrativi.</p>
      </section>

      {/* Facts */}
      <section aria-label="In breve" className="border-b border-border bg-surface">
        <ul className="mx-auto grid max-w-6xl grid-cols-2 gap-x-4 gap-y-3 px-4 py-5 sm:px-6 lg:grid-cols-4">
          {FACTS.map(({ icon: Icon, text, href }) => (
            <li key={text} className="flex items-center gap-2.5 text-sm">
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary-soft text-primary-text"><Icon className="size-4" /></span>
              {href ? <a href={href} rel="noopener" className="hover:underline">{text}</a> : <span>{text}</span>}
            </li>
          ))}
        </ul>
      </section>

      {/* Flow */}
      <Block title="Dal camion al cliente, in quattro passi" lead="Ogni movimento aggiorna la giacenza per ubicazione. Nessun foglio da ricopiare a fine giornata.">
        <ol className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {FLOW.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="relative rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
              <div className="flex items-center justify-between">
                <span className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground"><Icon className="size-5" /></span>
                <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
              </div>
              <h3 className="mt-3 text-base font-semibold sm:mt-4 sm:text-lg">{title}</h3>
              <p className="mt-1.5 text-xs text-muted-foreground sm:text-sm">{text}</p>
              {i < FLOW.length - 1 ? <ArrowRight aria-hidden className="absolute -right-3.5 top-1/2 z-10 hidden size-5 -translate-y-1/2 rounded-full bg-background text-muted-foreground lg:block" /> : null}
            </li>
          ))}
        </ol>
      </Block>

      {/* Handheld */}
      <section className="bg-sidebar text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:py-20">
          <div className="order-2 lg:order-1"><PhoneMock className="scale-110" /></div>
          <div className="order-1 lg:order-2">
            <p className="text-xs font-medium uppercase tracking-wide text-[hsl(214_95%_75%)]">Palmare</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Se la rete cade, il lavoro no.</h2>
            <p className="mt-4 max-w-xl text-white/75">Le operazioni restano sul dispositivo e si sincronizzano quando il collegamento torna, senza movimenti duplicati. Nei capannoni dove il Wi‑Fi non arriva ovunque, è la differenza tra lavorare e aspettare.</p>
            <ul className="mt-6 space-y-3 text-sm">
              {["Ricevimento, stoccaggio, picking e conteggi con la scansione dei codici", "Coda affidabile: nessuna operazione persa", "Blocco con PIN dopo l'inattività"].map((t) => (
                <li key={t} className="flex gap-3"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-success/20 text-success"><Check className="size-3.5" /></span><span className="text-white/85">{t}</span></li>
              ))}
            </ul>
            <Link href="/funzioni#palmare" className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-[hsl(214_95%_75%)] hover:underline">Tutte le funzioni del palmare <ArrowRight className="size-4" /></Link>
          </div>
        </div>
      </section>

      {/* Network + sectors */}
      <Block title="Per quali aziende" lead="Pensato per magazzini reali: distribuzione, produzione, conto terzi.">
        <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <div className="rounded-xl border border-border bg-surface p-6 shadow-card lg:self-start">
            <span className="grid size-10 place-items-center rounded-lg bg-primary-soft text-primary-text"><Network className="size-5" /></span>
            <h3 className="mt-4 text-lg font-semibold">Più sedi, più aziende, un solo accesso</h3>
            <p className="mt-2 text-sm text-muted-foreground">Trasferimenti tra magazzini con merce in transito, viste di rete e giacenze separate per azienda: utile ai gruppi e al conto terzi.</p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {SECTORS.map((s, i) => {
              const Icon = SECTOR_ICONS[i % SECTOR_ICONS.length];
              return (
                <li key={s.title} className="flex gap-3 rounded-xl border border-border bg-surface p-4 shadow-card">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground"><Icon className="size-4" /></span>
                  <div><h3 className="text-sm font-semibold">{s.title}</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{s.text}</p></div>
                </li>
              );
            })}
          </ul>
        </div>
        <p className="mt-5 text-sm"><Link href="/settori" className="inline-flex items-center gap-1.5 font-medium text-primary-text underline-offset-4 hover:underline">Vedi come lavora Stokka in ogni settore <ArrowRight className="size-4" /></Link></p>
      </Block>

      {/* Steps */}
      <section className="border-y border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Come iniziamo</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">Un passo alla volta, senza fermare l&apos;attività.</p>
          <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative border-l-2 border-primary/30 pl-5">
                <span className="absolute -left-[9px] top-0 grid size-4 place-items-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground">{i + 1}</span>
                <h3 className="font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <Block title="Domande frequenti">
        <Faq items={FAQ} />
      </Block>
      <CtaBand />
    </>
  );
}
