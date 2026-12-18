/** Public presentation of Stokka (home, features, sectors, security, contact). Written in Italian first: the product is built in Novara for Italian warehouses. */
/** The app, the sign-in and the MCP connector (Claude, ChatGPT) live here, and stay here. */
export const SITE_URL = "https://wms.titechdigital.it";
export const APP_URL = SITE_URL;
/** The commercial site of Stokka: the public pages below are served on this domain (same deployment, chosen by host). */
export const MARKETING_URL = "https://stokkawms.com";
export const MARKETING_HOSTS = ["stokkawms.com", "www.stokkawms.com"];
/**
 * true once stokkawms.com answers on Vercel: from then on the public pages on wms.titechdigital.it move there with a permanent redirect
 * and their canonical address becomes stokkawms.com. While false nothing changes on wms.titechdigital.it.
 */
export const MARKETING_LIVE = false;
/** Address of a public page: on stokkawms.com once it is live, on wms.titechdigital.it until then. */
export const publicUrl = (path: string) => `${MARKETING_LIVE ? MARKETING_URL : SITE_URL}${path}`;
export const MAIN_SITE = "https://www.titechdigital.it";
export const CONTACT = { email: "info@titechdigital.it", phone: "+39 350 9205365", phoneHref: "tel:+393509205365", whatsapp: "https://wa.me/393509205365?text=Ciao%20TiTech%2C%20vorrei%20parlare%20di%20Stokka%20WMS.", city: "Novara" };
export const CSA_REGISTRY = "https://cloudsecurityalliance.org/star/registry/titech-digital/services/stokka-cloud-based-warehouse-management-system-wms";

export interface Feature { title: string; text: string }
export interface FeatureGroup { id: string; title: string; lead: string; items: Feature[] }

export const HIGHLIGHTS: Feature[] = [
  { title: "Sviluppato a Novara", text: "Stokka nasce in TiTech Digital. Non siamo rivenditori: chi risponde è la squadra che scrive il codice." },
  { title: "Dal ricevimento alla spedizione", text: "Scorte, ubicazioni, picking, imballaggio, spedizioni, resi e inventario in un unico sistema." },
  { title: "Il palmare funziona anche senza rete", text: "Le operazioni restano sul dispositivo e si sincronizzano quando il collegamento torna, senza duplicati." },
  { title: "Più sedi, più aziende", text: "Un solo accesso per più magazzini e più aziende, con trasferimenti tra siti e viste di rete." },
];

export const GROUPS: FeatureGroup[] = [
  {
    id: "operazioni", title: "Operazioni di magazzino", lead: "Ogni movimento aggiorna la giacenza per ubicazione: sai cosa c'è e dove.",
    items: [
      { title: "Scorte e ubicazioni", text: "Giacenze per sede e ubicazione, zone e scaffali, trasferimenti, rettifiche con approvazione e storico dei movimenti." },
      { title: "Ricevimento e stoccaggio", text: "Arrivi attesi, differenze registrate subito, assegnazione automatica o guidata dell'ubicazione, cross-docking." },
      { title: "Picking, imballaggio e spedizione", text: "Prelievo con scansione di ubicazione e articolo, picking a ondate, controllo del collo, etichette e documenti di trasporto." },
      { title: "Inventario ciclico", text: "Conteggi a rotazione senza fermare il magazzino, con analisi delle differenze e rettifiche tracciate." },
      { title: "Resi e quarantena", text: "Gestione dei resi con decisione su cosa rimettere a stock e cosa isolare." },
      { title: "Lotti, seriali e kit", text: "Tracciabilità dal ricevimento all'ordine spedito, scadenze, numeri di serie e composizione di kit." },
    ],
  },
  {
    id: "palmare", title: "Palmare e operatori", lead: "Pensato per chi lavora in piedi, con un lettore in mano.",
    items: [
      { title: "Applicazione per palmare", text: "Ricevimento, stoccaggio, picking, trasferimenti e conteggi con la scansione dei codici a barre." },
      { title: "Funziona anche offline", text: "Coda affidabile sul dispositivo: nessuna operazione persa se la rete cade e nessun movimento duplicato al ritorno." },
      { title: "Blocco dispositivo con PIN", text: "Il dispositivo si blocca dopo l'inattività e riparte con il PIN dell'operatore." },
    ],
  },
  {
    id: "rete", title: "Più sedi e più aziende", lead: "Quando il magazzino cresce, il sistema è già pronto.",
    items: [
      { title: "Multi-sito", text: "Trasferimenti tra magazzini con merce in transito e ricevimento nel sito di destinazione, anche da palmare." },
      { title: "Multi-azienda", text: "Più aziende nello stesso ambiente, con un solo accesso e viste separate: utile per i gruppi e per il conto terzi." },
      { title: "Viste di rete", text: "Giacenze e movimenti di tutta la rete in una sola schermata." },
    ],
  },
  {
    id: "clienti", title: "Clienti e destinatari", lead: "Meno telefonate, più informazioni disponibili da sole.",
    items: [
      { title: "Tracking per il destinatario", text: "Una pagina pubblica per ogni spedizione, con aggiornamenti anche via email, senza dover accedere al sistema." },
      { title: "Portale clienti", text: "Un accesso dedicato per il cliente committente, per consultare giacenze e ordini." },
      { title: "Etichette e documenti", text: "Editor visuale per etichette, packing list e DDT; stampa su stampanti termiche; più formati di codice a barre." },
    ],
  },
  {
    id: "integrazioni", title: "Integrazioni", lead: "Il magazzino non vive da solo.",
    items: [
      { title: "API e webhook", text: "API pubbliche con chiavi dedicate ed eventi in uscita firmati per collegare gestionale, e-commerce e altri sistemi." },
      { title: "EDI", text: "Scambio di messaggi EDI con partner commerciali che lo richiedono." },
      { title: "TiTechERP e altri gestionali", text: "Il nostro gestionale TiTechERP è già collegato; per altri sistemi si valuta caso per caso." },
    ],
  },
];

export const SECTORS: { title: string; text: string; href?: string }[] = [
  { title: "Distributori e grossisti", text: "Molti articoli, ordini frequenti e orari di chiusura stretti: ubicazioni chiare e picking guidato riducono errori e tempi." },
  { title: "Aziende manifatturiere", text: "Materie prime, semilavorati e prodotto finito, con lotti, scadenze e inventario ciclico senza fermare la linea.", href: "/blog/gestionale-magazzino-aziende-manifatturiere-novarese/" },
  { title: "Operatori logistici e conto terzi", text: "Più clienti nello stesso magazzino, giacenze separate, tracking e documenti per cliente.", href: "/blog/wms-operatori-logistici-conto-terzi-novara/" },
  { title: "E-commerce con magazzino proprio", text: "Ordini da più canali, spedizioni giornaliere, resi e un palmare in mano agli operatori.", href: "/blog/magazzino-ecommerce-piccole-dimensioni/" },
  { title: "Gruppi con più sedi", text: "Trasferimenti tra siti e viste di rete, con un solo accesso per tutte le aziende del gruppo." },
];

/** Attività senza capannone: stesse funzioni, guide sul sito principale. */
export const SMALL_SECTORS: { title: string; text: string; href: string }[] = [
  { title: "Negozi e punti vendita", text: "Il retrobottega con un indirizzo, scorte minime che avvisano prima, merce tra più negozi.", href: "/blog/gestione-scorte-negozio-punto-vendita/" },
  { title: "Studi dentistici e medici", text: "Materiali di consumo, lotti e scadenze, armadi e cassetti come ubicazioni, più sedi.", href: "/blog/gestione-materiali-studio-dentistico-medico/" },
  { title: "Ristoranti, bar e catering", text: "Dispensa e celle, il primo che scade esce per primo, avvisi prima del servizio.", href: "/blog/magazzino-ristorante-scorte-scadenze/" },
  { title: "Officine e impiantisti", text: "Il furgone come magazzino, materiale per cantiere, numeri di serie dei pezzi installati.", href: "/blog/magazzino-officina-impiantisti-furgoni/" },
];

export const STEPS: Feature[] = [
  { title: "Conversazione sui flussi", text: "Capiamo cosa entra, cosa esce e dove si perde tempo. Se sei a Novara, veniamo in magazzino." },
  { title: "Prova sui tuoi dati", text: "Carichiamo articoli e ubicazioni reali e proviamo un flusso con i tuoi operatori." },
  { title: "Avvio per gradi", text: "Si parte da ricevimento e stoccaggio, poi picking e spedizioni, senza fermare l'attività." },
  { title: "Assistenza diretta", text: "Un unico referente. Le richieste di modifica arrivano a chi può farle." },
];

export const FAQ: { q: string; a: string; href: string; label: string }[] = [
  { q: "Stokka è un prodotto di TiTech Digital o lo rivendete?", a: "È un prodotto nostro: lo sviluppiamo e lo manteniamo noi, a Novara. Non rivendiamo software di terzi.", href: "/blog/come-nasce-stokka-wms/", label: "Come nasce Stokka WMS" },
  { q: "Serve installare qualcosa?", a: "No. Stokka è un servizio cloud: si usa dal browser e dal palmare, senza server da gestire.", href: "/stokka/cosa-puo-fare-stokka/", label: "Cosa può fare Stokka WMS" },
  { q: "Funziona con il mio gestionale?", a: "Ha API e webhook e si collega con scambio di eventi o di file. Si valuta in base al sistema che usi.", href: "/blog/integrazione-wms-erp/", label: "Integrazione WMS ed ERP: flussi e test" },
  { q: "Cosa succede se in magazzino manca la rete?", a: "Il palmare conserva le operazioni e le invia al ritorno del collegamento, senza perdere né duplicare movimenti.", href: "/stokka/cosa-puo-fare-stokka/#palmare", label: "Il palmare offline, nel dettaglio" },
  { q: "Come si prova?", a: "Con una prova guidata sui tuoi articoli e sulle tue ubicazioni, un flusso alla volta. Non usiamo dati di esempio.", href: "/stokka/prova-stokka-live/", label: "Prova Stokka dal vivo, con script e video" },
  { q: "Quanto costa?", a: "Dipende da sedi, utenti e integrazioni. Dopo una prima conversazione ti inviamo una proposta scritta.", href: "/blog/quanto-costa-un-wms-in-italia/", label: "Quanto costa un WMS in Italia" },
  { q: "I miei dati restano miei?", a: "Sì. Puoi esportarli e le richieste di uscita si chiariscono prima di iniziare. Le informazioni sulla sicurezza sono pubbliche nel registro CSA STAR.", href: "/blog/sicurezza-stokka-wms-csa-star/", label: "Sicurezza di Stokka WMS e CSA STAR" },
];

/** Guide sul sito principale: in fondo a ogni pagina pubblica (link interni utili anche alla SEO). */
export const GUIDES: [string, string][] = [
  ["/blog/cos-e-un-wms-definizione-funzioni/", "Cos'è un WMS"],
  ["/blog/serve-un-wms-se-hai-un-erp/", "Serve un WMS se hai già un ERP?"],
  ["/blog/da-excel-a-wms-quando-passare/", "Da Excel a un WMS"],
  ["/blog/quanto-costa-un-wms-in-italia/", "Quanto costa un WMS in Italia"],
  ["/blog/wms-per-ogni-settore/", "Un WMS per ogni settore"],
  ["/stokka/wms-novara/", "WMS a Novara"],
];

/** Public marketing pages written in Italian: the page language is declared as "it" there (the app itself is multilingual and keeps "en"). */
export const PUBLIC_IT_PATHS = ["/", "/funzioni", "/settori", "/sicurezza", "/contatti"];
/** Pages a visitor of stokkawms.com may open there: the public pages, the connector pages and plain files. Everything else is the app. */
export function isMarketingPath(path: string): boolean {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return PUBLIC_IT_PATHS.includes(clean) || /^\/(chatgpt|claude)(\/|$)/.test(clean) || clean.startsWith("/_next/") || /\.[a-z0-9]{2,12}$/i.test(clean);
}

/**
 * Which domain answers a path. Pure, so it can be tested:
 *  - on stokkawms.com the app's paths (sign-in, dashboard, handheld, API, MCP, OAuth) go to wms.titechdigital.it;
 *  - on wms.titechdigital.it, once MARKETING_LIVE, the public pages go to stokkawms.com;
 *  - anywhere else (local, preview deployments) nothing moves.
 */
export function hostRedirect(host: string, path: string, search: string, live = MARKETING_LIVE): string | null {
  const h = host.toLowerCase().split(":")[0];
  if (MARKETING_HOSTS.includes(h)) return isMarketingPath(path) ? null : `${APP_URL}${path}${search}`;
  if (live && h === new URL(APP_URL).hostname) {
    const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
    if (PUBLIC_IT_PATHS.includes(clean)) return `${MARKETING_URL}${clean === "/" ? "/" : clean}${search}`;
  }
  return null;
}

export function pageLang(path: string): "it" | "en" {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return PUBLIC_IT_PATHS.includes(clean) ? "it" : "en";
}
