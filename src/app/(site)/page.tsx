import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Boxes, Check, MapPin, PackageCheck, ScanLine, Truck, WifiOff, Building2, ClipboardCheck } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Reveal } from "@/components/site/reveal";
import { CtaBand, Faq } from "@/components/site/site-shell";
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


const GUIDES = [
  ["/blog/cos-e-un-wms-definizione-funzioni/", "Cos'è un WMS: definizione e funzioni"],
  ["/blog/serve-un-wms-se-hai-un-erp/", "Serve un WMS se hai già un ERP?"],
  ["/blog/da-excel-a-wms-quando-passare/", "Da Excel a un WMS: quando passare"],
  ["/blog/quanto-costa-un-wms-in-italia/", "Quanto costa un WMS in Italia"],
  ["/stokka/wms-novara/", "WMS a Novara: software sviluppato sul territorio"],
];

function Shot({ src, mobile, alt, w, h }: { src: string; mobile: string; alt: string; w: number; h: number }) {
  return (
    <>
      <div className="mx-auto w-[250px] overflow-hidden rounded-[1.5rem] border border-border shadow-pop sm:hidden">
        <Image src={mobile} alt={alt} width={780} height={1400} sizes="250px" className="h-auto w-full" />
      </div>
      <Image src={src} alt={alt} width={w} height={h} sizes="(min-width: 1152px) 1100px, 100vw" className="hidden h-auto w-full sm:block" />
    </>
  );
}

const FEATURES = [
  { icon: Truck, title: "Ricevimento", text: "Arrivi attesi, differenze registrate alla banchina, stoccaggio con ubicazione suggerita." },
  { icon: MapPin, title: "Ubicazioni", text: "Giacenza per sede, zona e scaffale, con la planimetria interattiva del magazzino." },
  { icon: ScanLine, title: "Picking guidato", text: "Scansione di ubicazione e articolo: il palmare ferma l’errore prima che parta l’ordine." },
  { icon: PackageCheck, title: "Spedizioni", text: "Imballaggio, etichette, documenti di trasporto e tracking per il destinatario." },
  { icon: ClipboardCheck, title: "Inventario ciclico", text: "Conteggi ciechi, differenze da approvare, rettifiche sempre tracciate." },
  { icon: WifiOff, title: "Palmare offline", text: "Si lavora anche senza rete e si sincronizza dopo, senza movimenti duplicati." },
  { icon: Building2, title: "Più sedi e aziende", text: "Un solo accesso per tutti i magazzini, con trasferimenti e viste di rete." },
  { icon: Boxes, title: "Lotti e tracciabilità", text: "Dal ricevimento al cliente: lotti, scadenze, seriali e richiamo di un lotto." },
];

const STATS = [
  ["39", "moduli di schermate"],
  ["3", "lingue: italiano, albanese, inglese"],
  ["58", "migrazioni del database"],
  ["0", "server da gestire"],
];

const ROWS = [
  {
    tag: "Giacenze",
    title: "Sai sempre dove sta ogni articolo",
    text: "Ogni articolo, lotto e ubicazione in una tabella che filtri, ordini ed esporti. Rettifiche con approvazione e storico di ogni movimento.",
    points: ["Giacenza per ubicazione, in tempo reale", "Rettifiche con approvazione", "Storico completo dei movimenti"],
    link: ["/funzioni#operazioni", "Le funzioni di magazzino"],
    shot: { src: "/site/giacenze.webp", mobile: "/site/m-giacenze.webp", alt: "La schermata delle giacenze di Stokka, con SKU, ubicazione, quantità e stato", w: 1920, h: 1200 },
  },
  {
    tag: "Operazioni",
    title: "Dal ricevimento alla spedizione, in un posto solo",
    text: "Ordini, prelievi, imballaggio e trasferimenti seguono lo stesso flusso. Vedi cosa è in ritardo e cosa è pronto, senza telefonare in magazzino.",
    points: ["Stato di ogni ordine in un colpo d’occhio", "Prelievo guidato per priorità", "Trasferimenti tra sedi con merce in transito"],
    link: ["/funzioni#operazioni", "Tutte le operazioni"],
    shot: { src: "/site/ordini.webp", mobile: "/site/m-ordini.webp", alt: "Elenco ordini di Stokka per canale e stato", w: 1800, h: 1125 },
  },
];

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />

      <section className="relative overflow-hidden bg-surface">
        <div aria-hidden="true" className="dots pointer-events-none absolute inset-x-0 top-0 h-[640px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-[radial-gradient(60%_60%_at_50%_0%,hsl(221_83%_53%/0.16),transparent_70%)]" />
        <div className="relative mx-auto max-w-6xl px-4 pt-14 text-center sm:px-6 sm:pt-20">
          <Link href="/funzioni#palmare" className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted-foreground shadow-card hover:text-foreground">
            <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">Novità</span>
            Palmare che lavora anche senza rete <ArrowRight className="size-3" />
          </Link>
          <h1 className="mx-auto mt-6 max-w-4xl text-balance text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.035em] sm:text-7xl">
            Il magazzino sotto controllo, ogni giorno
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-balance text-lg text-muted-foreground">
            Stokka è il WMS cloud sviluppato a Novara: ricevi, stocca, preleva e spedisci sapendo sempre cosa c&apos;è e dove.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link href="/contatti" className={buttonVariants({ size: "xl", className: "w-full sm:w-auto" })}>Richiedi una prova</Link>
            <Link href="/funzioni" className={buttonVariants({ size: "xl", variant: "secondary", className: "w-full sm:w-auto" })}>Scopri le funzioni <ArrowRight /></Link>
          </div>
          <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
            {["Nessun server da gestire", "Palmare anche offline", "Assistenza diretta"].map((t) => (
              <li key={t} className="inline-flex items-center gap-1.5"><Check className="size-4 text-success" />{t}</li>
            ))}
          </ul>

          <div className="relative mx-auto mt-12 max-w-5xl">
            <div aria-hidden="true" className="absolute -inset-x-6 -top-6 bottom-0 -z-10 rounded-[2rem] bg-gradient-to-b from-primary/10 to-transparent blur-2xl" />
            <div className="mx-auto w-[260px] overflow-hidden rounded-[1.75rem] border border-border bg-surface shadow-pop sm:hidden">
              <Image src="/site/m-dashboard.webp" alt="Il cruscotto di Stokka su telefono: ordini in ritardo, giacenze e capacità" width={780} height={1400} sizes="260px" priority className="h-auto w-full" />
            </div>
            <div className="hidden overflow-hidden rounded-t-xl border border-b-0 border-border bg-surface shadow-pop sm:block">
              <div className="flex items-center gap-1.5 border-b border-border bg-subtle px-3 py-2.5" aria-hidden="true">
                <span className="size-2.5 rounded-full bg-border" /><span className="size-2.5 rounded-full bg-border" /><span className="size-2.5 rounded-full bg-border" />
                <span className="mx-auto rounded-md bg-surface px-3 py-0.5 text-[11px] text-muted-foreground">wms.titechdigital.it</span>
              </div>
              <video
                className="block h-auto w-full bg-surface"
                autoPlay muted loop playsInline controls preload="metadata"
                poster="/site/stokka-in-azione-poster.webp"
                aria-label="Stokka in azione: cruscotto, giacenze, ricevimento, prelievo guidato, ubicazioni, ordini e trasferimenti"
              >
                <source src="/site/stokka-in-azione.mp4" type="video/mp4" />
              </video>
            </div>
            <div className="absolute -bottom-10 -right-4 hidden w-[170px] overflow-hidden rounded-[1.5rem] border border-border bg-surface shadow-pop lg:block xl:-right-10 xl:w-[200px]">
              <Image src="/site/palmare.webp" alt="Il palmare di Stokka" width={780} height={1316} sizes="200px" className="h-auto w-full" />
            </div>
          </div>
        </div>
      </section>
      <p className="border-b border-border bg-surface pb-3 text-center text-xs text-muted-foreground">Schermate e video registrati sull’app reale di Stokka, con dati dimostrativi.</p>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold text-primary-text">Funzioni</p>
          <h2 className="mt-2 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Tutto quello che serve a un magazzino</h2>
          <p className="mt-3 text-muted-foreground">Un unico sistema per le operazioni di ogni giorno, dal camion al cliente.</p>
        </div>
        <div className="mt-10 grid gap-4 lg:grid-cols-3">
          <Reveal className="relative overflow-hidden rounded-2xl border border-border bg-surface p-6 shadow-card lg:col-span-2">
            <span className="inline-flex size-9 items-center justify-center rounded-lg bg-primary-soft text-primary-text"><MapPin className="size-5" /></span>
            <h3 className="mt-4 text-xl font-semibold tracking-tight">Ubicazioni e giacenze</h3>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">Giacenza per sede, zona e scaffale, con la planimetria interattiva del magazzino. Rettifiche con approvazione e storico di ogni movimento.</p>
            <div className="mt-6 -mb-6 overflow-hidden rounded-t-lg border border-b-0 border-border shadow-pop sm:ml-10">
              <Image src="/site/ubicazioni.webp" alt="La mappa delle ubicazioni di Stokka con l’utilizzo per zona" width={1800} height={1125} sizes="(min-width: 1024px) 640px, 100vw" className="h-auto w-full" />
            </div>
          </Reveal>
          <Reveal delay={80} className="relative overflow-hidden rounded-2xl border border-border bg-foreground p-6 text-surface shadow-card">
            <span className="inline-flex size-9 items-center justify-center rounded-lg bg-white/10 text-white"><ScanLine className="size-5" /></span>
            <h3 className="mt-4 text-xl font-semibold tracking-tight">Picking guidato</h3>
            <p className="mt-1.5 text-sm text-white/70">Scansione di ubicazione e articolo: il palmare ferma l’errore prima che parta l’ordine.</p>
            <div className="mx-auto mt-6 -mb-14 w-[190px] overflow-hidden rounded-[1.5rem] border border-white/20">
              <Image src="/site/palmare-prelievo.webp" alt="Il prelievo guidato sul palmare di Stokka" width={780} height={1688} sizes="190px" className="h-auto w-full" />
            </div>
          </Reveal>
          {FEATURES.filter((f) => !["Ubicazioni", "Picking guidato"].includes(f.title)).map(({ icon: Icon, title, text }, i) => (
            <Reveal key={title} delay={(i % 3) * 80} className="rounded-2xl border border-border bg-surface p-6 shadow-card transition-shadow hover:shadow-pop">
              <span className="inline-flex size-9 items-center justify-center rounded-lg bg-primary-soft text-primary-text"><Icon className="size-5" /></span>
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-center text-sm"><Link href="/funzioni" className="font-medium text-primary-text hover:underline">Vedi tutte le funzioni →</Link></p>
      </section>

      {ROWS.map((r, i) => (
        <section key={r.tag} className={i % 2 === 0 ? "border-y border-border bg-surface" : ""}>
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-2 lg:gap-16">
            <Reveal className={i % 2 === 1 ? "lg:order-2" : ""}>
              <p className="text-sm font-semibold text-primary-text">{r.tag}</p>
              <h2 className="mt-2 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">{r.title}</h2>
              <p className="mt-3 text-muted-foreground">{r.text}</p>
              <ul className="mt-5 space-y-2 text-sm">
                {r.points.map((p) => <li key={p} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" />{p}</li>)}
              </ul>
              <p className="mt-6 text-sm"><Link href={r.link[0]} className="font-medium text-primary-text hover:underline">{r.link[1]} →</Link></p>
            </Reveal>
            <Reveal delay={120} className="overflow-hidden rounded-xl border border-border bg-surface shadow-pop">
              <Shot {...r.shot} />
            </Reveal>
          </div>
        </section>
      ))}

      <section className="relative overflow-hidden bg-sidebar text-white">
        <div aria-hidden="true" className="pointer-events-none absolute -right-40 top-0 size-[520px] rounded-full bg-primary/30 blur-3xl" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-24 lg:grid-cols-[1fr_auto] lg:gap-20">
          <div className="max-w-xl">
            <p className="text-sm font-semibold text-blue-300">Palmare</p>
            <h2 className="mt-2 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Il palmare lavora anche se la rete cade</h2>
            <p className="mt-3 text-white/70">Ricevimento, stoccaggio, picking e conteggi con la scansione dei codici. Le operazioni restano sul dispositivo e si sincronizzano quando il collegamento torna, senza movimenti duplicati. Dopo un po&apos; di inattività il dispositivo si blocca e riparte con il PIN dell&apos;operatore.</p>
            <p className="mt-6 text-sm"><Link href="/funzioni#palmare" className="font-medium text-blue-300 hover:underline">Le funzioni del palmare →</Link></p>
          </div>
          <div className="mx-auto w-[240px] overflow-hidden rounded-[1.75rem] border border-white/20 shadow-pop sm:w-[270px]">
            <Image src="/site/palmare.webp" sizes="280px" alt="Il menu del palmare di Stokka: ricevi, stoccaggio, preleva, conteggio, sposta, cerca" width={780} height={1316} className="h-auto w-full" />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
        <dl className="grid grid-cols-2 gap-y-8 text-center lg:grid-cols-4 lg:divide-x lg:divide-border">
          {STATS.map(([n, l]) => (
            <div key={l}>
              <dt className="text-5xl font-semibold tracking-[-0.04em] sm:text-6xl">{n}</dt>
              <dd className="mx-auto mt-1 max-w-[12rem] text-sm text-muted-foreground">{l}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 text-center text-xs text-muted-foreground">Numeri misurati sul codice di Stokka.</p>
      </section>

      <section className="border-y border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-primary-text">Come si parte</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Quattro passi, senza fermare l&apos;attività</h2>
          </div>
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-xl border border-border bg-background p-5">
                <span className="inline-flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{i + 1}</span>
                <h3 className="mt-3 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold text-primary-text">Per chi è</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Pensato per magazzini reali</h2>
        </div>
        <ul className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {SECTORS.map((s) => (
            <li key={s.title} className="rounded-xl border border-border bg-surface p-5 shadow-card">
              <h3 className="font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-center text-sm"><Link href="/settori" className="font-medium text-primary-text hover:underline">Come lavora Stokka in ogni settore →</Link></p>
      </section>

      <section className="border-y border-border bg-surface">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <p className="text-sm font-semibold text-primary-text">Guide</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">Per chi gestisce un magazzino</h2>
            <p className="mt-3 text-muted-foreground">Risposte pratiche, scritte da chi sviluppa Stokka.</p>
            <p className="mt-6 text-sm text-muted-foreground">Sviluppato e mantenuto da TiTech Digital a Novara. Scheda di Stokka nel <a href={CSA_REGISTRY} rel="noopener" className="font-medium text-primary-text hover:underline">registro CSA STAR</a>.</p>
          </div>
          <ul className="divide-y divide-border rounded-xl border border-border bg-background">
            {GUIDES.map(([href, label]) => (
              <li key={href}><a href={`${MAIN_SITE}${href}`} className="flex items-center justify-between gap-3 px-4 py-3.5 text-sm font-medium hover:bg-accent">{label}<ArrowRight className="size-4 shrink-0 text-muted-foreground" /></a></li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
        <h2 className="text-center text-3xl font-semibold tracking-tight sm:text-4xl">Domande frequenti</h2>
        <div className="mt-8"><Faq items={FAQ} /></div>
      </section>
      <CtaBand />
    </>
  );
}
