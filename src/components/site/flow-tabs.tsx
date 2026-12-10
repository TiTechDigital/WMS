"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { Check } from "lucide-react";

type Step = { id: string; label: string; title: string; text: string; points: string[]; src: string; mobile: string; alt: string; w: number; h: number };

const STEPS: Step[] = [
  {
    id: "ricevi", label: "Ricevi", title: "La merce arriva, il sistema sa già cosa aspettarsi",
    text: "L’arrivo è registrato prima che il camion attracchi. In banchina si contano i colli e le differenze restano scritte, con chi le ha viste e quando.",
    points: ["Arrivi attesi con quantità per riga", "Differenze e danni registrati alla banchina", "Ubicazione suggerita per lo stoccaggio"],
    src: "/site/entrate.webp", mobile: "/site/m-entrate.webp", alt: "Ricevimenti attesi in Stokka, con fornitore, arrivo e stato", w: 1800, h: 1125,
  },
  {
    id: "stocca", label: "Stocca", title: "Ogni articolo ha un indirizzo",
    text: "La giacenza non è un numero unico: è per sede, zona e scaffale. Quando qualcuno chiede dov’è un articolo, la risposta è un codice di ubicazione.",
    points: ["Giacenza per ubicazione, aggiornata a ogni movimento", "Mappa del magazzino con l’utilizzo per zona", "Rettifiche solo con approvazione"],
    src: "/site/ubicazioni.webp", mobile: "/site/m-ubicazioni.webp", alt: "La mappa delle ubicazioni di Stokka con l’utilizzo per zona", w: 1800, h: 1125,
  },
  {
    id: "preleva", label: "Preleva", title: "Il palmare ferma l’errore prima che parta",
    text: "L’operatore scansiona prima lo scaffale, poi l’articolo. Se uno dei due è sbagliato il palmare lo dice subito, non il cliente una settimana dopo.",
    points: ["Prelievo guidato per priorità", "Scansione di ubicazione e articolo", "Mancanti e salti con il motivo"],
    src: "/site/prelievo.webp", mobile: "/site/m-prelievo.webp", alt: "Prelievo guidato in Stokka: ubicazione da raggiungere, articolo e quantità", w: 1800, h: 1125,
  },
  {
    id: "spedisci", label: "Spedisci", title: "Ogni ordine ha uno stato che tutti vedono",
    text: "Ufficio e magazzino guardano la stessa lista: cosa è in ritardo, cosa è pronto, cosa è partito. Etichette, documenti e tracking escono dallo stesso posto.",
    points: ["Stato di ogni ordine in un colpo d’occhio", "Etichette, packing list e DDT", "Link di tracking per il destinatario"],
    src: "/site/ordini.webp", mobile: "/site/m-ordini.webp", alt: "Elenco ordini di Stokka per canale e stato", w: 1800, h: 1125,
  },
];

/** The four warehouse steps as tabs: picking one swaps the text and the real screenshot. */
export function FlowTabs() {
  const [i, setI] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const s = STEPS[i];
  const go = (n: number) => { const k = (n + STEPS.length) % STEPS.length; setI(k); tabs.current[k]?.focus(); };

  return (
    <div>
      <div role="tablist" aria-label="Il flusso di magazzino" className="-mx-4 flex gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        {STEPS.map((t, n) => (
          <button
            key={t.id} ref={(el) => { tabs.current[n] = el; }} role="tab" id={`tab-${t.id}`} aria-controls={`pan-${t.id}`} aria-selected={n === i} tabIndex={n === i ? 0 : -1}
            onClick={() => setI(n)}
            onKeyDown={(e) => { if (e.key === "ArrowRight") go(n + 1); if (e.key === "ArrowLeft") go(n - 1); }}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-colors ${n === i ? "bg-foreground text-surface" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
          >
            <span className="mr-1.5 font-mono text-xs opacity-60">0{n + 1}</span>{t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`pan-${s.id}`} aria-labelledby={`tab-${s.id}`} className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.6fr)] lg:gap-12">
        <div className="lg:pt-4">
          <h3 className="text-balance text-2xl font-semibold tracking-tight">{s.title}</h3>
          <p className="mt-3 text-muted-foreground">{s.text}</p>
          <ul className="mt-5 space-y-2.5 text-sm">
            {s.points.map((p) => <li key={p} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-foreground" />{p}</li>)}
          </ul>
        </div>
        <div>
          <div className="mx-auto w-[260px] overflow-hidden rounded-[1.5rem] shadow-pop ring-1 ring-black/5 sm:hidden">
            <Image key={s.mobile} src={s.mobile} alt={s.alt} width={780} height={1400} sizes="260px" className="h-auto w-full" />
          </div>
          <div className="hidden overflow-hidden rounded-xl shadow-pop ring-1 ring-black/5 sm:block">
            <Image key={s.src} src={s.src} alt={s.alt} width={s.w} height={s.h} sizes="(min-width: 1024px) 680px, 100vw" className="h-auto w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}
