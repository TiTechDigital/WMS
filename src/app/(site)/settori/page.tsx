import type { Metadata } from "next";
import { Block, Cards, CtaBand, PageHead } from "@/components/site/site-shell";
import { SECTORS, STEPS } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Per chi è Stokka",
  description: "Stokka WMS per distributori, aziende manifatturiere, operatori logistici e conto terzi, e-commerce con magazzino proprio e gruppi con più sedi.",
  alternates: { canonical: "/settori" },
};

export default function Page() {
  return (
    <>
      <PageHead eyebrow="Per chi è" title="Per i magazzini che vogliono smettere di cercare" lead="Stokka serve quando le persone sono più d'una, le ubicazioni più di poche decine o il cliente chiede tracciabilità." />
      <Block title="I settori"><Cards items={SECTORS} /></Block>
      <Block title="Come si parte" lead="Una prova piccola, misurabile e reversibile."><Cards items={STEPS} /></Block>
      <CtaBand />
    </>
  );
}
