# Piano backend, passo dopo passo

Obiettivo: rendere reale quello che il frontend già fa (dati salvati, utenti veri, più operatori insieme) senza riscrivere la logica di dominio.

## Scelte da confermare prima di partire (Passo 0)

| Decisione | Proposta | Perché |
|---|---|---|
| Linguaggio e API | TypeScript, Node 22, Fastify, validazione con Zod | La logica di dominio in `src/lib/domain` si riusa così com'è |
| Database | PostgreSQL 16 | Transazioni e blocchi di riga: servono per la giacenza |
| Accesso ai dati | Drizzle ORM con migrazioni SQL | Schema chiaro e tipi condivisi con il frontend |
| Multi-cliente (3PL) | Decidere ora: `tenant_id` su ogni tabella | Aggiungerlo dopo costa molto di più |
| Hosting | Da decidere (un'unica regione, backup giornalieri) | Serve per la CI e per il pilota |
| Sito pilota | Un solo magazzino con dati reali | Sposta le priorità in base all'uso vero |

Uscita del passo: scelte scritte in questo file.

## Passo 1: struttura del progetto
- Monorepo: `packages/domain` (la logica pura spostata da `src/lib/domain`), `apps/api`, `apps/web` (l'attuale frontend).
- `docker-compose` con Postgres, comandi `dev`, `test`, `migrate`, CI che esegue lint, tipi, test unitari e e2e.
- Uscita: l'attuale suite (152 unitari, 117 e2e) passa invariata dopo lo spostamento.

## Passo 2: schema dati e migrazioni
Tabelle: tenant, sito, utente, ruolo, prodotto, ubicazione, giacenza, **movimenti (ledger)**, LPN, ASN e righe, ordine e righe e prenotazioni, task di picking, trasferimenti, rettifiche, inventari ciclici, resi, spedizioni e colli, appuntamenti, ispezioni, kit e costruzioni, fatture, documenti, registro attività.
- Vincoli nel database: giacenza mai negativa, riservato ≤ totale, somma LPN ≤ giacenza, ID univoci per sito.
- Script di seed che riproduce i dati di prova di oggi.
- Uscita: migrazioni applicabili e annullabili, seed funzionante, test sui vincoli.

## Passo 3: autenticazione e autorizzazione
- Login con password (Argon2) e sessioni con cookie sicuri, scadenza e logout; opzionale SSO più avanti.
- La tabella `MIN_ROLE` viene applicata **sul server** a ogni richiesta, insieme all'isolamento per tenant e per sito.
- Registro attività scritto dal server, non dal client.
- Uscita: test che provano che un ruolo basso non riesce a fare l'azione anche chiamando l'API a mano.

## Passo 4: nucleo giacenza e ledger (il passo più delicato)
- Una sola funzione transazionale `postMovement` che aggiorna giacenza e scrive il movimento append-only nello stesso commit.
- Blocchi di riga e chiavi di idempotenza, così due operatori o un doppio click non duplicano nulla.
- Test di concorrenza: molte prenotazioni in parallelo sulla stessa merce non superano mai la disponibilità; i movimenti sommati riproducono sempre il saldo.
- Uscita: i test del ledger e della concorrenza passano su Postgres vero.

## Passo 5: i flussi, uno alla volta (ognuno con API, test e collegamento al frontend)
1. Anagrafiche (prodotti, ubicazioni, fornitori, clienti) e import CSV.
2. Ricevimento e putaway (ASN, LPN).
3. Ordini, allocazione FEFO/FIFO, prenotazioni, modifica e annullamento.
4. Picking, packing e spedizione.
5. Resi, inventari ciclici e rettifiche con la regola dei due approvatori.
6. Trasferimenti, riassortimenti, pianificazione ondate e regole.
7. Qualità, kit, appuntamenti baia e cross-dock.
8. Fatturazione e documenti (file su object storage, non nel database).
- Uscita per ogni flusso: i test unitari del dominio e gli e2e esistenti passano contro l'API vera.

## Passo 6: collegare il frontend
- Sostituire lo store in memoria con un client API (TanStack Query): caricamenti, errori, aggiornamenti ottimistici dove sicuri.
- Il confine esiste già: le azioni dello store diventano chiamate API con lo stesso nome e le stesse regole di errore.
- Uscita: gli e2e girano su un database di test con i dati del seed.

## Passo 7: tempo reale e offline
- Aggiornamenti in diretta (SSE o WebSocket) per code di picking, ricevimenti e allarmi.
- Coda di scritture offline per i terminali RF con risoluzione dei conflitti.

## Passo 8: integrazioni
- Corrieri veri (tariffe, etichette, tracking) tramite un provider; stampa ZPL su stampanti di rete.
- ERP, EDI e webhook in uscita. Ognuna dietro un'interfaccia, con un finto per i test.

## Passo 9: sicurezza e operatività
- Backup e ripristino provati, log strutturati, metriche e allarmi, limiti di frequenza, gestione dei segreti, politica di conservazione dati.
- Prova di carico con il volume del sito pilota; revisione di sicurezza.

## Passo 10: pilota e go-live
- Un solo sito, in parallelo al sistema attuale (modalità ombra) per qualche settimana, poi passaggio.
- Le funzioni successive si decidono sui problemi trovati lì.

## Cosa serve da te
1. Conferma dello stack e dell'hosting (o dimmi se hai vincoli).
2. Multi-cliente sì o no da subito.
3. Il sito pilota e un esempio di dati reali (prodotti, ubicazioni).
4. Quali integrazioni sono davvero necessarie per il pilota (corriere, ERP, stampanti).

## Stato avanzamento (backend)

- **Passo 0 – decisioni**: multi-tenant dall'inizio; Fastify + Postgres 16 con **SQL puro (`pg`) e migrazioni SQL** al posto di Drizzle (meno magia, controllo totale su transazioni e lock); Zod per la validazione.
- **Passo 1–2 – struttura e schema**: `apps/api`, migrazione `001_core.sql` (tenant, siti, utenti, sessioni, prodotti, ubicazioni, giacenze, ledger e audit append-only con trigger, vincoli CHECK).
- **Passo 3 – autenticazione**: login con scrypt, sessioni in cookie httpOnly (nel DB solo l'hash del token), blocco dopo 5 tentativi, controllo Origin, permessi lato server riusando `can()` del frontend. 10 test.
- **Passo 4 – ledger**: `postMovement` unico percorso transazionale (lock di riga, no giacenza negativa, idempotenza, riserve), verifica `ledgerMismatches`. Test di concorrenza: nessuna vendita oltre la giacenza. 13 test.
- **Seed**: `SEED_PASSWORD=… npm run seed` carica il dataset demo passando da `postMovement` (ledger completo, verificato).
- **Passo 5 – flusso 1, ricezione**: ASN con righe, ricezione parziale/totale, tolleranza +10%, idempotenza per riga, test di concorrenza. Migrazione `002_inbound.sql`.
- **Flusso 2, uscita**: ordini, allocazione tutto-o-niente (scadenza più vicina prima, giacenza bloccata esclusa), picking, spedizione che scarica dal ledger, annullo che libera le riserve. Migrazione `003_outbound.sql`. Test: due ordini in gara per la stessa merce, solo uno vince.
- **Flusso 3, movimenti**: trasferimenti atomici tra ubicazioni e blocco/sblocco giacenza (quarantena, QC), con audit.
- **CI**: `.github/workflows/api.yml` (Postgres 16, typecheck e test).
- **Flusso 4, rettifiche e inventari**: richiesta e approvazione da persone diverse (vincolo anche nel database), l'inventario corregge rispetto alla giacenza attuale. Migrazione `004_adjustments.sql`.
- **Flusso 5, resi**: rientro in giacenza o direttamente bloccato (danneggiato/quarantena), idempotente.
- **Passo 6, avviato**: client API tipizzato `src/lib/api-client.ts` (cookie di sessione, chiavi di idempotenza, errori tipizzati, 4 test) e proxy `/api/*` in `next.config.ts` con `API_URL`.
- **Passo 6, collegamento (modalità API)**: con `NEXT_PUBLIC_API_MODE=1` e `API_URL=http://localhost:4000` il frontend usa il server.
  - Accesso vero (azienda, email, password; cookie httpOnly, sessione ripresa da `/auth/me`).
  - Prodotti, ubicazioni, giacenze e ledger arrivano dal server (`src/store/api-sync.tsx`, mappatori in `src/lib/api-mappers.ts`).
  - Collegata in scrittura: blocco/sblocco giacenza. Verificato con browser reale: accesso, giacenze dal server, quarantena, riga in `audit_log`.
  - Le azioni non ancora collegate sono **rifiutate con un avviso** invece di cambiare dati solo locali; i moduli non ancora serviti (ordini, ricezioni, ecc.) risultano vuoti.
  - Senza la variabile, tutto funziona come prima sui dati demo.
- **Passo 6, ordini e ricezioni collegati**: in modalità API gli ordini arrivano dal server e il pulsante di avanzamento esegue allocazione, picking e spedizione sul server (annullo incluso); creare un ordine o un ASN passa dal server; la conferma di un ASN registra a stock solo la differenza non ancora ricevuta, quindi ripetere il click è sicuro. Verificato dal browser contro il backend: ordine allocato, prelevato e spedito (ledger −5, stock sceso), ASN ricevuto parzialmente (18 su 20, una sola riga nel ledger anche con click ripetuti).
  - L'orologio dell'app in modalità API è quello reale (nella demo resta fissato).
  - Limiti: il server ha meno stati dei flussi a schermo (un ordine prelevato appare «pronto alla spedizione»; arrivato / controllo qualità / sistemazione restano solo a schermo fino al completamento); indirizzi, corriere, priorità e canale non sono ancora nel modello del server; picking per task e packing a cartoni restano da collegare.
- **Passo 6, trasferimenti, rettifiche e resi collegati** (migrazione `005_transfers_rma.sql`). Verificato dal browser contro il backend:
  - **Rettifica** creata da un operatore e approvata da un manager dalla pagina: stock −2 nel ledger, audit scritto. Il pulsante «registra subito» in modalità API crea comunque la richiesta, perché il server impone una seconda persona.
  - **Trasferimento** richiesto, avviato e completato: due movimenti nel ledger (scadenza più vicina prima, merce bloccata o riservata esclusa); se manca merce non cambia nulla.
  - **Reso** (RMA) richiesto, autorizzato e ricevuto: le unità rimesse a scaffale rientrano a stock, quelle scartate o in quarantena no.
  - Limiti: trasferimenti tra magazzini non supportati dal server; gli inventari ciclici e i compiti di picking restano da collegare; la ubicazione delle unità rese è dedotta (dove il prodotto già si trova).
- **Passo 6, inventari ciclici collegati** (migrazione `006_counts.sql`, 5 test). Verificato dal browser: inventario programmato dal supervisore, avviato e contato da un operatore (salvataggio mentre si digita), inviato in revisione, approvato da un manager: nel ledger −2 (da 685 a 683), tre righe di audit. Chi ha contato non può approvare (controllo nel codice e vincolo nel database); la differenza è misurata sulla giacenza attuale, non su quella di quando è stato creato l'inventario.
- **Passo 7, tempo reale** (consegnato): ogni scrittura riuscita invia un NOTIFY di Postgres con il solo id azienda; un canale SSE (`/events`) avvisa i browser della stessa azienda, che ricaricano dall'API. Verificato con due browser: un supervisore crea un ordine e un'altra sessione lo vede comparire senza ricaricare, anche attraverso il proxy del frontend. Un'altra azienda non riceve nulla (test).
- **Passo 9, sicurezza e operazioni** (consegnato in parte): limite di tentativi di accesso per indirizzo, header di sicurezza, log senza credenziali, backup con ripristino provato (`apps/api/scripts`), guida in `docs/OPERATIONS.md` con i limiti ancora aperti.
- **Passo 6, spedizioni collegate** (migrazione `007_shipments.sql`, 3 test). Verificato dal browser: ordine prelevato, etichetta acquistata dalla pagina Spedizioni (corriere, servizio, collo con tracking), salvata sul server, ricomparsa dopo il ricaricamento e poi annullata; audit `shipment.labelled` e `shipment.voided`. Regole imposte dal server: un solo set di etichette attivo per ordine, niente più unità di quelle ordinate né prodotti fuori ordine, tracking unico, etichette non annullabili dopo la spedizione. **Le etichette vere vengono dal corriere: i numeri di tracking restano quelli generati dall'app finché non c'è un account corriere.**
- **Test automatici contro il backend vero** (`npm run test:e2e:api`, config `playwright.api.config.ts`, cartella `e2e-api/`): database nuovo (`wms_e2e`) migrato e popolato, API su 4100, app costruita in modalità API in `.next-api` su 3200. 11 test dal browser, tutti passati: accesso (password errata, cookie httpOnly, sessione dopo il ricaricamento), ordine allocato/prelevato/spedito con controllo sulla giacenza, ricezione parziale con doppia conferma, rettifica a due persone, trasferimento, reso, inventario ciclico con due persone, etichetta e annullo, tempo reale tra due sessioni, permessi, blocco giacenza. Sostituiscono gli script a mano; il job `e2e` in `.github/workflows/api.yml` li esegue in CI (non ancora girato su GitHub).
- **Passo 6, banchina e qualità collegate** (migrazione `008_dock_quality.sql`, 9 test backend, 2 test dal browser: ora 13 in `e2e-api/`). Banchina: nessuna doppia prenotazione di una porta, **imposta dal database** (vincolo di esclusione su intervalli di tempo: quattro prenotazioni simultanee sulla stessa porta e fascia, ne passa una sola), fasce di massimo 4 ore, solo porte di tipo banchina, stati con regole. Qualità: l'apertura blocca subito la giacenza, il verdetto lo calcola il server dal piano di campionamento (non il client), una sola ispezione aperta per giacenza, la segnalazione danni fallisce subito e segna la merce come danneggiata.
- **Passo 6, seriali e kit collegati** (migrazione `009_serials_kits.sql`, 6 test backend, 2 test dal browser: ora 15 in `e2e-api/`). Seriali: registrazione dalla pagina contro giacenza reale (mai più seriali in stock delle unità a magazzino, anche con richieste simultanee: le righe di giacenza si bloccano), niente duplicati nell'azienda, ciclo di vita con regole (in stock → spedito → reso → scartato), «spedito» richiede un ordine prelevato con una riga per quel prodotto, storico non modificabile. Kit: la costruzione consuma i componenti dal ledger (scadenza più vicina, mai merce bloccata o riservata), tutto o niente. Correzioni emerse dai test: gli id del server si sostituiscono in un colpo solo (un clic durante il ricaricamento non trova più mappe vuote), un ricaricamento più vecchio non può sovrascrivere uno più nuovo, il caricamento dei magazzini è in parallelo, e a ogni (ri)connessione del canale SSE si ricarica per recuperare i cambi persi.
  - Limite noto: ogni ricaricamento fa circa 15 richieste per magazzino; con 3 magazzini e molte modifiche ravvicinate il limite di 600 richieste/minuto per indirizzo può scattare. Da risolvere con un endpoint unico di sincronizzazione o ricarico del solo magazzino attivo.
- **Passo 6, fatturazione e documenti collegati** (migrazioni `010_billing.sql` e `011_documents.sql`, 7 test backend, 2 test dal browser: ora 17 in `e2e-api/`).
  - Fatturazione: listino per azienda e fatture calcolate **dal server** (riusa le stesse regole del frontend: righe prelevate, unità, cartoni, trasporto con ricarico, minimo, imposta). Un ordine può stare in una sola fattura valida (indice univoco; tre richieste simultanee ne emettono una sola); annullare una fattura libera i suoi ordini; pagata e annullata sono definitive; solo ruolo Manager. Il cliente è il nome scritto sull'ordine, perché il server non ha ancora un'anagrafica clienti.
  - Documenti: i file stanno nel database (max 5 MB, quindi coperti dal backup), arrivano come base64, il server controlla tipo, estensione e **i primi byte** (un eseguibile rinominato `.pdf` viene rifiutato), ripulisce il nome, li serve sempre come download con `nosniff` e senza cache. Caricare: Operator; eliminare: Supervisor. Limite: per file grandi o molti file servirà un archivio a oggetti.
  - Il limite di richieste per indirizzo passa da 600 a 3000 al minuto (ogni ricaricamento ne fa circa 17 per magazzino). Resta da fare un endpoint unico di sincronizzazione.
- **Passo 6, ultimo giro di collegamenti** (migrazioni `012`–`015`, 101 test backend, 22 test dal browser in `e2e-api/`):
  - Catalogo: modifica prodotto, importazione CSV **tutto o niente** (un errore su una riga non salva nulla), stato ubicazione, richiamo lotto in un solo passo (tutte le righe del lotto in quarantena, scritto nell'audit) e quarantena della merce scaduta.
  - Regole del magazzino (un documento per azienda, validato dal server); fornitori, clienti e operatori come anagrafiche salvate sul server (solo ruoli abilitati).
  - Pallet (LPN): «Etichetta merce sfusa» crea un LPN per pallet; spostamento **attraverso il ledger** (rifiuta merce bloccata, ubicazione bloccata o piena, mescolanza di lotti); divisione e unione; se la giacenza scende (prelievo, rettifica) gli LPN si riducono in automatico.
  - Picking per compito: allocare un ordine crea il compito con le righe prese dalle prenotazioni; assegnazione, avvio/pausa e conferma riga per riga (quantità limitata a quella prenotata); l'ultima riga completa il compito e mette l'ordine in «prelevato».
  - Ordini: priorità e modifica quantità prima del picking (libera le prenotazioni, torna «nuovo», da riallocare).
  - Corretto un difetto reale trovato dal lint: `assignTask` leggeva un elenco di compiti non aggiornato.
  - **Ancora solo a schermo, rifiutati con un avviso in modalità API**: ordine di arretrato (`createBackorderOrder`) e assegnazione cross-dock. Gli stati intermedi di ricezione (arrivato / controllo / sistemazione) restano locali fino al completamento.
- **Sincronizzazione in una sola richiesta** (`GET /sync`, 4 test): ogni ricaricamento della schermata passava da circa 18 richieste per magazzino a una sola. Il server esegue le stesse letture dentro il processo, attraverso gli stessi controlli di accesso (un ruolo che non può leggere un elenco riceve `null`, es. le fatture per un Viewer); le letture interne portano un segreto per processo e non consumano il limite di richieste, mentre un'intestazione falsificata non lo aggira (test). Il limite per indirizzo torna a 600 al minuto.
- **Prossimo**: integrazioni (corrieri, richiedono account), modalità offline, monitoraggio e reimpostazione password. aggiungendo i mappatori e aggiungendo ogni azione a `CONNECTED_ACTIONS`; poi tempo reale e offline (passo 7).

Eseguire: `cd apps/api && npm test` (serve Postgres, `TEST_DATABASE_URL`).
