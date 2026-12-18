import type { Metadata } from "next";
import { PageJsonLd } from "@/components/site/page-jsonld";
import { Block, Cards, CtaBand, PageHead } from "@/components/site/site-shell";
import { CSA_REGISTRY, MAIN_SITE, MARKETING_LIVE, publicUrl } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Sicurezza e CSA STAR",
  description: "Sicurezza di Stokka WMS: accesso con verifica in due passaggi, ruoli e permessi, registro delle operazioni e documentazione pubblica nel registro CSA STAR.",
  alternates: { canonical: MARKETING_LIVE ? publicUrl("/sicurezza") : "https://www.titechdigital.it/stokka/sicurezza/" },
};

const ITEMS = [
  { title: "Ruoli e permessi", text: "Cinque ruoli, dal sola lettura all'amministratore, per far fare a ciascuno solo ciò che gli compete." },
  { title: "Verifica in due passaggi", text: "L'accesso può richiedere un codice da applicazione di autenticazione." },
  { title: "Registro delle operazioni", text: "Le azioni rilevanti sono registrate con utente e momento, per poterle ricostruire." },
  { title: "Dati esportabili", text: "I tuoi dati restano tuoi e possono essere esportati." },
];

export default function Page() {
  return (
    <>
      <PageJsonLd path="/sicurezza" name="Sicurezza e CSA STAR" description="Sicurezza di Stokka WMS: accesso con verifica in due passaggi, ruoli e permessi, registro delle operazioni e documentazione pubblica nel registro CSA STAR." />
      <PageHead eyebrow="Sicurezza" title="Sicurezza documentata, non solo dichiarata" lead="Per Stokka è pubblicata nel registro della Cloud Security Alliance l'autovalutazione STAR Level 1, insieme alla voce STAR Level 2 Attestation." />
      <Block title="Cosa trovi nel prodotto"><Cards items={ITEMS} /></Block>
      <Block title="Documentazione pubblica" lead="Leggi i documenti nel registro e il perimetro della valutazione.">
        <ul className="space-y-2 text-sm">
          <li><a className="text-primary-text underline-offset-4 hover:underline" href={CSA_REGISTRY} rel="noopener">Scheda di Stokka nel registro CSA STAR</a></li>
          <li><a className="text-primary-text underline-offset-4 hover:underline" href={`${MAIN_SITE}/stokka/sicurezza/`}>Perimetro e dettagli sulla sicurezza</a></li>
          <li><a className="text-primary-text underline-offset-4 hover:underline" href={`${MAIN_SITE}/blog/sicurezza-stokka-wms-csa-star/`}>Come leggere la documentazione CSA STAR</a></li>
        </ul>
      </Block>
      <CtaBand />
    </>
  );
}
