import type { Metadata } from "next";
import { PageJsonLd } from "@/components/site/page-jsonld";
import { Block, Cards, CtaBand, PageHead } from "@/components/site/site-shell";
import { MAIN_SITE, publicUrl, SECTORS, SMALL_SECTORS, STEPS } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Per chi è Stokka",
  description: "Stokka WMS per distributori, aziende manifatturiere, operatori logistici ed e-commerce, ma anche per negozi, studi medici, ristoranti e officine: non serve un capannone.",
  alternates: { canonical: publicUrl("/settori") },
};

export default function Page() {
  return (
    <>
      <PageJsonLd path="/settori" name="Per chi è Stokka" description="Stokka WMS per distributori, aziende manifatturiere, operatori logistici ed e-commerce, ma anche per negozi, studi medici, ristoranti e officine: non serve un capannone." />
      <PageHead eyebrow="Per chi è" title="Per i magazzini di ogni dimensione, anche senza camion" lead="Se hai qualcosa da comprare, conservare e ritrovare, hai un magazzino. Può essere un capannone con le banchine o un armadio in uno studio: le funzioni sono le stesse." />
      <Block title="Magazzini e logistica"><Cards items={SECTORS} /></Block>
      <Block title="Anche senza capannone" lead="Un retrobottega, una dispensa, un furgone. Si usa dal telefono e si parte da uno scaffale.">
        <Cards items={SMALL_SECTORS} />
        <a href={`${MAIN_SITE}/blog/wms-per-ogni-settore/`} className="mt-6 inline-flex items-center gap-1 text-sm font-medium text-primary-text hover:underline">Stokka per ogni settore →</a>
      </Block>
      <Block title="Come si parte" lead="Una prova piccola, misurabile e reversibile."><Cards items={STEPS} /></Block>
      <CtaBand />
    </>
  );
}
