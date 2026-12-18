import type { Metadata } from "next";
import { PageJsonLd } from "@/components/site/page-jsonld";
import { Mail, MessageCircle, Phone } from "lucide-react";
import { Block, PageHead } from "@/components/site/site-shell";
import { CONTACT, publicUrl } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Richiedi una prova",
  description: "Parla con la squadra che sviluppa Stokka WMS a Novara: scrivici, chiamaci o usa WhatsApp. Prepariamo una prova con i tuoi articoli e le tue ubicazioni.",
  alternates: { canonical: publicUrl("/contatti") },
};

const subject = encodeURIComponent("Richiesta di prova Stokka WMS");
const body = encodeURIComponent("Ciao, vorrei provare Stokka.\n\nAzienda:\nArticoli (circa):\nUbicazioni (circa):\nGestionale in uso:\nSedi:\n");

export default function Page() {
  const items = [
    { icon: Mail, label: "Scrivici", value: CONTACT.email, href: `mailto:${CONTACT.email}?subject=${subject}&body=${body}` },
    { icon: Phone, label: "Chiamaci", value: CONTACT.phone, href: CONTACT.phoneHref },
    { icon: MessageCircle, label: "WhatsApp", value: "Scrivici su WhatsApp", href: CONTACT.whatsapp },
  ];
  return (
    <>
      <PageJsonLd path="/contatti" name="Richiedi una prova" description="Parla con la squadra che sviluppa Stokka WMS a Novara: scrivici, chiamaci o usa WhatsApp. Prepariamo una prova con i tuoi articoli e le tue ubicazioni." />
      <PageHead eyebrow="Contatti" title="Parliamo del tuo magazzino" lead={`Siamo a ${CONTACT.city}. Dicci quanti articoli e quante ubicazioni hai, che gestionale usi e dove perdi più tempo: ti rispondiamo con una prima valutazione.`} />
      <Block title="Come raggiungerci">
        <div className="grid gap-4 sm:grid-cols-3">
          {items.map(({ icon: Icon, label, value, href }) => (
            <a key={label} href={href} className="rounded-lg border border-border bg-surface p-5 shadow-card transition-colors hover:bg-accent">
              <Icon className="size-5 text-primary" aria-hidden />
              <p className="mt-3 font-medium">{label}</p>
              <p className="text-sm text-muted-foreground">{value}</p>
            </a>
          ))}
        </div>
        <p className="mt-6 max-w-2xl text-sm text-muted-foreground">Cosa serve per una prova: un elenco degli articoli e delle ubicazioni (anche un foglio Excel) e la descrizione di un flusso, per esempio il ricevimento. La prova si fa con i tuoi dati, un flusso alla volta.</p>
      </Block>
    </>
  );
}
