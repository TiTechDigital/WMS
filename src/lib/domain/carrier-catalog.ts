/**
 * Every carrier Stokka lists. `integration` names a built-in connector (prices, labels, tracking through the carrier's own API); the others can be
 * connected as a "custom connection": the company enters the carrier's services and prices, and the connection goes live once Stokka has reviewed it.
 * `track` is the carrier's public tracking page ({tracking} is replaced); it is the default the customer can edit.
 */
export interface CatalogCarrier { id: string; name: string; regions: string; color: string; integration: "gls" | "brt" | "dhl" | "ups" | "fedex" | "easypost" | "sendcloud" | "stokka" | null; track: string | null; icon: string | null; aggregator?: boolean; aka?: string; via?: ("easypost" | "sendcloud")[] }

const c = (id: string, name: string, regions: string, color: string, track: string | null, integration: CatalogCarrier["integration"] = null, icon: string | null = null, extra: Partial<CatalogCarrier> = {}): CatalogCarrier => ({ id, name, regions, color, track, integration, icon, ...extra });

export const CARRIER_CATALOG: CatalogCarrier[] = [
  // Built in: the carrier's own API.
  c("gls", "GLS", "Europe", "#061AB1", "https://gls-group.com/IT/it/ricerca-spedizioni?match={tracking}", "gls"),
  c("brt", "BRT (Bartolini)", "Italy", "#D0121A", "https://www.mybrt.it/it/mybrt/my-parcels/incoming?parcelNumber={tracking}", "brt"),
  c("dhl", "DHL Express", "Worldwide", "#FFCC00", "https://www.dhl.com/global-en/home/tracking.html?tracking-id={tracking}", "dhl", "dhl"),
  c("ups", "UPS", "Worldwide", "#351C15", "https://www.ups.com/track?tracknum={tracking}", "ups", "ups"),
  c("fedex", "FedEx (includes TNT)", "Worldwide", "#4D148C", "https://www.fedex.com/fedextrack/?trknbr={tracking}", "fedex", "fedex", { aka: "TNT TNT Express TNT Italia" }),
  // Stokka Shipping: no setup, no keys; Stokka's own accounts, billed by Stokka per label.
  c("stokka", "Stokka Shipping", "No setup, no keys. DPD, GLS, BRT, USPS, Royal Mail and more, billed per label by Stokka", "#2563EB", null, "stokka", null, { aggregator: true }),
  // Aggregators: one account reaches many carriers, with live prices and labels.
  c("easypost", "EasyPost", "Worldwide (USPS, Canada Post, Royal Mail, DPD UK and more)", "#0E5BDB", null, "easypost", null, { aggregator: true }),
  c("sendcloud", "Sendcloud", "Europe (DPD, PostNL, bpost, Colissimo, InPost, SDA and more)", "#0B6BFF", null, "sendcloud", null, { aggregator: true }),
  // Custom connection (reviewed by Stokka).
  c("dhl-parcel", "DHL Parcel / eCommerce", "Europe", "#D40511", "https://www.dhl.com/global-en/home/tracking.html?tracking-id={tracking}", null, null, { via: ["easypost", "sendcloud"] }),
  c("dpd", "DPD", "Europe", "#DC0032", "https://tracking.dpd.de/status/en_US/parcel/{tracking}", null, "dpd", { via: ["sendcloud"] }),
  c("dpd-uk", "DPD UK", "United Kingdom", "#DC0032", "https://track.dpd.co.uk/parcels/{tracking}", null, "dpd", { via: ["easypost"] }),
  c("sda", "SDA (Poste Delivery Business)", "Italy", "#FFCC00", "https://www.sda.it/wps/portal/Servizi_online/ricerca_spedizioni?locale=it&tracing.letteraVettura={tracking}", null, null, { via: ["sendcloud"] }),
  c("poste-italiane", "Poste Italiane", "Italy", "#FFCC00", "https://www.poste.it/cerca/index.html#/risultati-spedizioni/{tracking}"),
  c("fercam", "Fercam", "Italy / Europe", "#E2001A", null),
  c("geodis", "Geodis", "Europe", "#E30613", null),
  c("db-schenker", "DB Schenker", "Worldwide", "#E2001A", "https://www.dbschenker.com/app/tracking-public/?refNumber={tracking}"),
  c("kuehne-nagel", "Kuehne+Nagel", "Worldwide", "#003C78", null),
  c("xpo", "XPO Logistics", "Europe / USA", "#E20613", null),
  c("inpost-it", "InPost Italia", "Italy", "#FFCD00", "https://inpost.it/trova-il-tuo-pacco?number={tracking}", null, null, { via: ["sendcloud"] }),
  c("inpost", "InPost", "Poland / Europe", "#FFCD00", "https://inpost.pl/sledzenie-przesylek?number={tracking}", null, null, { via: ["sendcloud"] }),
  c("correos", "Correos", "Spain", "#FFCD00", "https://www.correos.es/es/es/herramientas/localizador/envios/detalle?tracking-number={tracking}", null, null, { via: ["sendcloud"] }),
  c("correos-express", "Correos Express", "Spain", "#FFCD00", null),
  c("seur", "SEUR", "Spain", "#E30613", "https://www.seur.com/livetracking/?segOnlineIdentificador={tracking}", null, null, { via: ["sendcloud"] }),
  c("mrw", "MRW", "Spain", "#E30613", "https://www.mrw.es/seguimiento_envios/MRW_resultados_consultas.asp?num_envio={tracking}", null, null, { via: ["sendcloud"] }),
  c("nacex", "Nacex", "Spain", "#E30613", null),
  c("ctt", "CTT", "Portugal", "#DF0024", "https://www.ctt.pt/feapl_2/app/open/objectSearch/objectSearch.jspx?objects={tracking}", null, null, { via: ["sendcloud"] }),
  c("postnl", "PostNL", "Netherlands", "#FF6600", "https://postnl.nl/tracktrace/?B={tracking}&P=&D=NL&T=C", null, null, { via: ["sendcloud"] }),
  c("bpost", "bpost", "Belgium", "#E30613", "https://track.bpost.cloud/btr/web/#/search?itemCode={tracking}", null, null, { via: ["sendcloud"] }),
  c("colissimo", "Colissimo (La Poste)", "France", "#FFCC00", "https://www.laposte.fr/outils/suivre-vos-envois?code={tracking}", null, null, { via: ["sendcloud"] }),
  c("chronopost", "Chronopost", "France", "#0064A8", "https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT={tracking}", null, null, { via: ["sendcloud"] }),
  c("mondial-relay", "Mondial Relay", "France / Europe", "#E30613", "https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition={tracking}", null, null, { via: ["sendcloud"] }),
  c("deutsche-post", "Deutsche Post", "Germany", "#FFCC00", "https://www.deutschepost.de/sendung/simpleQuery.html?form.sendungsnummer={tracking}", null, "deutschepost", { via: ["sendcloud"] }),
  c("hermes-de", "Hermes Germany", "Germany", "#00A1E4", "https://www.myhermes.de/empfangen/sendungsverfolgung/sendungsinformation/#{tracking}", null, "hermes", { via: ["sendcloud"] }),
  c("austrian-post", "Austrian Post", "Austria", "#FFCC00", "https://www.post.at/sv/sendungsdetails?snr={tracking}"),
  c("swiss-post", "Swiss Post", "Switzerland", "#FFCC00", "https://www.post.ch/en/pages/tracking?formattedParcelCodes={tracking}"),
  c("posti", "Posti", "Finland", "#FF6900", "https://www.posti.fi/en/tracking#/lahetys/{tracking}"),
  c("postnord", "PostNord", "Nordics", "#00A0D6", "https://www.postnord.se/en/tracking?shipmentId={tracking}"),
  c("bring", "Bring", "Nordics", "#5BC500", "https://tracking.bring.com/tracking/{tracking}"),
  c("royal-mail", "Royal Mail", "United Kingdom", "#E30613", "https://www.royalmail.com/track-your-item#/tracking-results/{tracking}", null, null, { via: ["easypost", "sendcloud"] }),
  c("parcelforce", "Parcelforce Worldwide", "United Kingdom", "#E30613", "https://www.parcelforce.com/track-trace?trackNumber={tracking}"),
  c("evri", "Evri", "United Kingdom", "#00A1E4", "https://www.evri.com/track-a-parcel/{tracking}", null, null, { via: ["sendcloud"] }),
  c("usps", "USPS", "United States", "#333366", "https://tools.usps.com/go/TrackConfirmAction?tLabels={tracking}", null, "usps", { via: ["easypost"] }),
  c("canada-post", "Canada Post", "Canada", "#E30613", "https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor={tracking}", null, null, { via: ["easypost"] }),
  c("purolator", "Purolator", "Canada", "#E30613", "https://www.purolator.com/en/shipping/tracker?pin={tracking}", null, null, { via: ["easypost"] }),
  c("aramex", "Aramex", "Middle East / Worldwide", "#E30613", "https://www.aramex.com/track/results?ShipmentNumber={tracking}"),
  c("australia-post", "Australia Post", "Australia", "#DC1928", "https://auspost.com.au/mypost/track/#/details/{tracking}", null, null, { via: ["easypost"] }),
  c("japan-post", "Japan Post", "Japan", "#E60012", "https://trackings.post.japanpost.jp/services/srv/search/direct?searchKind=S004&locale=ja&reqCodeNo1={tracking}"),
  c("yamato", "Yamato Transport", "Japan", "#FFD700", "https://toi.kuronekoyamato.co.jp/cgi-bin/tneko?number00=1&number01={tracking}"),
  c("sf-express", "SF Express", "China", "#000000", "https://www.sf-express.com/chn/en/dynamic_function/waybill/#search/bill-number/{tracking}"),
  c("correios-br", "Correios", "Brazil", "#FFCC00", "https://rastreamento.correios.com.br/app/index.php?objeto={tracking}"),
  c("estafeta", "Estafeta", "Mexico", "#E30613", "https://rastreo3.estafeta.com/RastreoWebInternet/consultaEnvio.do?guias={tracking}"),
  c("posta-shqiptare", "Posta Shqiptare", "Albania", "#E30613", null),
];
export const catalogById = (id: string) => CARRIER_CATALOG.find((x) => x.id === id);
export const logoPath = (id: string) => `/carriers/${id}.svg`;
