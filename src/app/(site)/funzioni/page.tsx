import type { Metadata } from "next";
import { PageJsonLd } from "@/components/site/page-jsonld";
import Image from "next/image";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Block, Cards, CtaBand, PageHead } from "@/components/site/site-shell";
import { GROUPS, MARKETING_LIVE, publicUrl } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Funzioni del WMS",
  description: "Tutte le funzioni di Stokka WMS: scorte e ubicazioni, ricevimento, picking, spedizioni, lotti, resi, palmare offline, multi-sito, tracking, API ed EDI.",
  alternates: { canonical: MARKETING_LIVE ? publicUrl("/funzioni") : "https://www.titechdigital.it/stokka/cosa-puo-fare-stokka/" },
};

type Shot = { src: string; m?: string; alt: string; caption: string; w: number; h: number };
const WIDE = { w: 1800, h: 1125 };
const PHONE = { w: 780, h: 1688 };
const SHOTS: Record<string, Shot[]> = {
  operazioni: [
    { src: "/site/prelievo.webp", m: "/site/m-prelievo.webp", alt: "Prelievo guidato in Stokka: ubicazione da raggiungere, articolo e quantità", caption: "Prelievo guidato: dove andare, cosa prendere, quanto", ...WIDE },
    { src: "/site/ubicazioni.webp", m: "/site/m-ubicazioni.webp", alt: "Mappa delle ubicazioni di Stokka con l'utilizzo per zona", caption: "Mappa delle ubicazioni e utilizzo per zona", ...WIDE },
    { src: "/site/entrate.webp", m: "/site/m-entrate.webp", alt: "Elenco dei ricevimenti attesi in Stokka con le differenze", caption: "Ricevimenti attesi e differenze registrate subito", ...WIDE },
    { src: "/site/analisi.webp", m: "/site/m-analisi.webp", alt: "Schermata di analisi di Stokka con volumi, evasione e accuratezza", caption: "Analisi: volumi, evasione e accuratezza", ...WIDE },
  ],
  palmare: [
    { src: "/site/palmare-ricevimento.webp", alt: "Palmare Stokka: ricevimenti aperti da scansionare", caption: "Ricevimento da palmare", ...PHONE },
    { src: "/site/palmare-prelievo.webp", alt: "Palmare Stokka: attività di prelievo con priorità", caption: "Attività di prelievo per priorità", ...PHONE },
  ],
  rete: [
    { src: "/site/trasferimenti.webp", m: "/site/m-trasferimenti.webp", alt: "Trasferimenti di merce tra siti in Stokka", caption: "Trasferimenti tra magazzini con merce in transito", ...WIDE },
  ],
  clienti: [
    { src: "/site/ordini.webp", m: "/site/m-ordini.webp", alt: "Elenco ordini di Stokka per canale e stato", caption: "Ordini per canale e stato", ...WIDE },
  ],
};

function Gallery({ id }: { id: string }) {
  const shots = SHOTS[id];
  if (!shots) return null;
  const phone = shots[0].w === PHONE.w;
  return (
    <div className={phone ? "mt-8 flex flex-wrap justify-center gap-6" : `mt-8 grid gap-6 ${shots.length > 1 ? "md:grid-cols-2" : ""}`}>
      {shots.map((s) => (
        <figure key={s.src} className={phone ? "w-[220px] sm:w-[250px]" : ""}>
          <div className={`overflow-hidden border border-border shadow-pop ${phone ? "rounded-[1.5rem]" : "rounded-lg"}`}>
            {phone || !s.m ? (
              <Image src={s.src} alt={s.alt} width={s.w} height={s.h} sizes="250px" className="h-auto w-full" />
            ) : (
              <>
                <Image src={s.m} alt={s.alt} width={780} height={1400} sizes="250px" className="mx-auto h-auto w-[250px] sm:hidden" />
                <Image src={s.src} alt={s.alt} width={s.w} height={s.h} sizes="(min-width: 1152px) 560px, 100vw" className="hidden h-auto w-full sm:block" />
              </>
            )}
          </div>
          <figcaption className="mt-2 text-xs text-muted-foreground">{s.caption}</figcaption>
        </figure>
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageJsonLd path="/funzioni" name="Funzioni del WMS" description="Tutte le funzioni di Stokka WMS: scorte e ubicazioni, ricevimento, picking, spedizioni, lotti, resi, palmare offline, multi-sito, tracking, API ed EDI." />
      <PageHead eyebrow="Funzioni" title="Tutto quello che serve a un magazzino" lead="Dalle operazioni di tutti i giorni alle integrazioni con il gestionale: cosa fa Stokka, gruppo per gruppo.">
        <Link href="/contatti" className={buttonVariants({ size: "lg" })}>Richiedi una prova</Link>
      </PageHead>
      <p className="mx-auto max-w-6xl px-4 pt-4 text-xs text-muted-foreground sm:px-6">Le schermate sono quelle reali di Stokka, con dati dimostrativi.</p>
      {GROUPS.map((g) => (
        <Block key={g.id} id={g.id} title={g.title} lead={g.lead}><Cards items={g.items} /><Gallery id={g.id} /></Block>
      ))}
      <CtaBand />
    </>
  );
}
