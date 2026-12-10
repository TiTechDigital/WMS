import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Block, Cards, CtaBand, PageHead } from "@/components/site/site-shell";
import { GROUPS } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Funzioni del WMS",
  description: "Tutte le funzioni di Stokka WMS: scorte e ubicazioni, ricevimento, picking, spedizioni, lotti, resi, palmare offline, multi-sito, tracking, API ed EDI.",
  alternates: { canonical: "https://www.titechdigital.it/stokka/cosa-puo-fare-stokka/" },
};

export default function Page() {
  return (
    <>
      <PageHead eyebrow="Funzioni" title="Tutto quello che serve a un magazzino" lead="Dalle operazioni di tutti i giorni alle integrazioni con il gestionale: cosa fa Stokka, gruppo per gruppo.">
        <Link href="/contatti" className={buttonVariants({ size: "lg" })}>Richiedi una prova</Link>
      </PageHead>
      {GROUPS.map((g) => (
        <Block key={g.id} id={g.id} title={g.title} lead={g.lead}><Cards items={g.items} /></Block>
      ))}
      <CtaBand />
    </>
  );
}
