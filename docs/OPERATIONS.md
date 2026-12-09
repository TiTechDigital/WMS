# Operations: far girare il backend

## Variabili d'ambiente (backend, `apps/api`)

| Variabile | Significato | Valore consigliato in produzione |
|---|---|---|
| `DATABASE_URL` | Connessione Postgres 16 | utente con soli permessi sul proprio database |
| `PORT` | Porta del backend | 4000 |
| `NODE_ENV` | `production` attiva i cookie `Secure` e l'header HSTS | `production` |
| `ALLOWED_ORIGINS` | Origini ammesse per le richieste che modificano dati, separate da virgola | l'indirizzo pubblico del frontend |
| `TRUST_PROXY` | Quali proxy sono fidati per `X-Forwarded-For`. **Mai «tutto»**: un numero di passaggi (`1` = solo il proxy del servizio di hosting), oppure un elenco di indirizzi/CIDR dei proxy (`10.0.0.0/8`). Vuoto o `0` = nessun proxy fidato (l'indirizzo è quello della connessione). `true`, `all`, `*` fanno fallire l'avvio. Un numero troppo alto permette di falsificare l'indirizzo e aggirare il limite di accessi: **non aumentarlo senza misurare** (vedi sotto) | `1` finché non misurato |
| `EDGE_SECRETS` (API) / `EDGE_SECRET` (web, solo lato server) | Segreto condiviso tra l'edge di Vercel e l'API (almeno 32 caratteri, `openssl rand -hex 32`); l'API accetta fino a 2 valori separati da virgola per la rotazione. Con il segreto valido l'API usa l'indirizzo client passato dall'edge, altrimenti ignora le intestazioni di inoltro. Vedi `security/phase-2/api-proxy-security.md` | nessun controllo |
| `EDGE_ENFORCE` | `1` = l'API rifiuta ogni richiesta che non arriva dall'edge (tranne `/health` e `/ping`). Attivare solo dopo aver puntato gli agenti di stampa all'URL `/api` dell'app web | spento |
| `MFA_ENABLED`, `MFA_ENCRYPTION_KEY`, `MFA_STEP_UP_MINUTES` | Accesso a due fattori (TOTP) per gli Admin. La chiave (64 caratteri esadecimali) sta solo nel gestore dei segreti; perderla obbliga a reimpostare l'MFA di tutti | spento; 15 min |
| `SESSION_IDLE_MINUTES` | Minuti di inattività dopo i quali la sessione smette di funzionare (`0` = nessun limite) | `120` |
| `LOGIN_DELAY_BASE_MS` | Attesa dopo la prima password errata per lo stesso accesso; raddoppia fino a 4 s (`0` = spento) | `300` |
| `MIGRATION_DATABASE_URL` | Connessione del proprietario del database, usata solo per migrazioni e seed; `DATABASE_URL` può allora puntare al ruolo ristretto `wms_app` (isolamento per azienda con RLS, vedi `security/phase-2/tenant-isolation.md`) | uguale a `DATABASE_URL` |
| `ALLOW_PRODUCTION_DEMO_SEED` | Solo in `NODE_ENV=production`: con `SEED_DEMO_PASSWORD`, `SEED_ADMIN_EMAIL` o `SEED_BIG` creano dati/account demo **solo se** vale esattamente `I_UNDERSTAND_THIS_CREATES_DEMO_ACCOUNTS`. Altrimenti sono ignorati e viene scritto un avviso | non impostare |
| `ALLOW_SERVER_PRINTING` | `1` permette al server di aprire connessioni TCP verso stampanti senza print agent. Spento di default in produzione. In produzione richiede anche `SERVER_PRINTER_CIDRS` (es. `192.168.50.0/24`, non più largo di /8); `SERVER_PRINTER_PORTS` (default `9100,6101`) | non impostare: usare il print agent |
| `SESSION_TTL_HOURS` | Durata della sessione | 12 |
| `RATE_LIMIT_LOGIN_MAX` | Tentativi di accesso per indirizzo ogni 10 minuti | 20 |
| `RATE_LIMIT_MAX` | Richieste per indirizzo al minuto (ogni ricaricamento della schermata ne conta una sola, grazie a `/sync`) | 600 |

Frontend: `NEXT_PUBLIC_API_MODE=1` e `API_URL=<indirizzo del backend>` (letti in fase di build).

## Avvio

```
cd apps/api && npm ci && npm run migrate && npm start
SEED_PASSWORD=<12+ caratteri> npm run seed      # solo per dati di prova
```
Le migrazioni si applicano da sole all'avvio (con un lock, quindi più istanze insieme sono sicure).

## Cosa è già protetto

- Password con scrypt; sessioni a cookie httpOnly di cui nel database resta solo l'impronta; blocco account dopo 5 errori; limite di tentativi per indirizzo (429 con `Retry-After`).
- Permessi controllati sul server con la stessa tabella dei ruoli del frontend; ogni dato ha il suo `tenant_id`, un sito non assegnato risponde 404.
- Ledger e audit solo in aggiunta (trigger nel database); stesse regole di «due persone» imposte anche da vincoli del database.
- Header di sicurezza, risposte mai in cache, log senza cookie né password.
- Tempo reale: un messaggio «qualcosa è cambiato» per azienda (nessun dato dentro); il browser ricarica passando dall'API con i controlli di sempre.

## Backup e ripristino

```
DATABASE_URL=... BACKUP_DIR=/var/backups/wms KEEP_DAYS=14 apps/api/scripts/backup.sh
DATABASE_URL=... ADMIN_URL=postgres://superutente@host/postgres apps/api/scripts/restore-check.sh <file.dump>
```
Pianificare `backup.sh` ogni notte (cron o scheduler del provider) e `restore-check.sh` almeno una volta al mese: **un backup mai ripristinato non è un backup**. Provato qui: il file si ripristina e i conteggi di ledger, giacenze, ordini e audit coincidono con l'origine. Un backup logico perde fino a 24 ore di dati: per il pilota va bene, per un magazzino ad alto volume serve l'archiviazione continua dei WAL (PITR) del provider.

## Limiti noti (da chiudere prima del pilota)

- Il limite di richieste è in memoria: con più istanze del backend ogni istanza conta per conto suo.
- Nessun monitoraggio esterno né avvisi: collegare `/health` a un controllo esterno e i log a un raccoglitore.
- Nessuna rotazione delle sessioni dopo il cambio password e nessun reset password via email (servono un servizio di posta e un flusso dedicato).
- Il frontend non mostra ancora un avviso quando la connessione ai dati in tempo reale cade (si riconnette da sola).

## Persone e accessi

- L'**Admin** crea gli account da **Users & Access** (solo con il server collegato): nome, email, ruolo, sedi e, se serve, schermate in più o in meno rispetto al ruolo.
- La persona riceve una mail d'invito con un link valido 7 giorni e sceglie da sola la password. `MAIL_FROM` deve essere un indirizzo del dominio verificato su Resend. `MAIL_REDIRECT_TO` serve solo in prova (dominio non verificato) e va lasciata vuota in produzione.
- Il **ruolo** decide cosa si può fare (il server lo fa rispettare); le **schermate** decidono cosa si vede nel menu. Un Admin vede sempre tutto e non può disattivarsi da solo.
- Tabella schermate per ruolo: `src/lib/domain/modules.ts`. Permessi per azione: `src/lib/domain/permissions.ts`.

## Mappa del magazzino (grandi magazzini)

- La mappa (`/locations`) regge migliaia di scaffali: fino a 8.000 elementi per sede, disegno fino a 1.000 × 1.000 m. Da lontano gli scaffali sono disegnati come blocchi colorati, da vicino si vedono campate e ripiani; si disegna solo ciò che è sullo schermo.
- Chi ha il permesso `layout.edit` (Manager) parte da un **modello** (edificio vuoto o centro di distribuzione con baie, zone, scaffalature e cella frigo), poi disegna zone, scaffali, muri, porte (baia/varco/uscita) e colonne. **Ripeti** crea file di scaffali schiena contro schiena con corridoio; si seleziona a gruppi (rettangolo, Maiusc-clic, Ctrl+A), si allinea e si distribuisce.
- **Crea le ubicazioni per ogni scaffale** genera in blocco i codici (tutto o niente, a blocchi da massimo 60.000 ubicazioni per richiesta). Le ubicazioni già esistenti vengono collocate, non duplicate.
- **Immagine di sfondo** (PNG, JPEG o WebP, max 5 MB): la planimetria dell'architetto sotto il disegno, da scalare finché un muro noto corrisponde ai metri reali. Si salva nel database (migrazione `019_layout_large.sql`); serve aver salvato la mappa almeno una volta.
- **Attività di prelievo**: colora ogni campata per le unità uscite negli ultimi 30 giorni (spedizioni e prelievi dal libro mastro), per vedere le zone calde.
- Scorciatoie in modifica: V selezione, H mano, Z zona, R scaffale, W muro, D porta, C colonna, T testo, Maiusc+R ruota, Ctrl+D duplica, Ctrl+A tutto, Spazio per spostarsi.
- Limiti noti: rotazione solo a 90°, una mappa per sede, nessun percorso di prelievo calcolato dalla mappa, non verificata su touch screen reali.

## Stokka AI (assistente)

- **Provider:** Groq (API compatibile OpenAI). Su Render aggiungi `GROQ_API_KEY` (la chiave non va mai in chat né nel repo). Senza chiave l'assistente non compare.
- **Migrazione 020** crea impostazioni per azienda, conversazioni, messaggi, consumi, azioni proposte e bozze d'ordine d'acquisto.
- **Attivazione:** spenta di default. Un Admin la accende dall'assistente (icona ingranaggio) per la propria azienda: le domande e i dati necessari a rispondere vengono inviati a Groq, quindi va deciso consapevolmente.
- **Variabili opzionali:** `AI_MODEL` (default `llama-3.3-70b-versatile`), `AI_ALLOWED_MODELS` (elenco scelte dell'Admin), `AI_DAILY_TOKENS_PER_TENANT` (default 500000, modificabile per azienda), `AI_MESSAGES_PER_MINUTE` (per persona, default 12), `AI_PRICES` (prezzi $/milione di token per la stima costi; sono stime da verificare sul listino Groq).
- **Sicurezza:** ogni strumento filtra per azienda, magazzini assegnati, ruolo e schermate visibili alla persona; i testi letti dal database sono trattati come dati, mai come istruzioni. Le modifiche (trasferimento, rifornimento, bozza d'acquisto) sono solo *proposte*: chi le ha chieste preme "Invia per approvazione" e **un Admin deve approvarle** (icona approvazioni nel pannello, con contatore; può anche rifiutare con motivo). Se la richiesta è di un Admin basta la sua conferma. All'approvazione si ricontrollano permessi e magazzino di chi ha chiesto, giacenza e integrità; la richiesta scade dopo 24 ore, si esegue una volta sola e finisce nel registro audit (`ai.action.proposed/submitted/executed/rejected/failed`, con chi ha chiesto e chi ha approvato). Migrazione 021. Un trasferimento proposto nasce "richiesto": lo stock si muove quando lo si completa in Trasferimenti.
- **Costi/limiti:** consumi per messaggio in `ai_usage`; oltre il budget giornaliero l'assistente risponde che il limite è raggiunto.
- **Test:** i test automatici usano un modello simulato (`AI_PROVIDER=mock`, mai in produzione). La qualità delle risposte con il modello reale va verificata a mano dopo aver impostato la chiave.


## Handheld devices and the print agent (migrations 022, 023)

- Migration 022 adds `devices`; 023 adds print agents (`devices.kind = 'agent'`, `devices.agent_id`), `print_jobs` and `tenants.require_enrolled_handhelds`. Both run automatically on API start.
- A print agent needs a computer on the warehouse LAN with Node 18+; see `tools/print-agent/README.md`. Its key is stored hashed; re-issuing the code in Settings cuts the old key off.
- Turning on "Only enrolled handhelds may make changes" before every handheld is enrolled will stop handheld writes: enrol first.
- Device keys are checked on each request from the handheld screens (one indexed lookup). Labels not collected by an agent within 30 minutes are marked failed.
- Migration 024 adds `tenants.handheld_rules` (defaults: shelf scan on, reason off, first-expired-first-out warns) and `devices.health`.

## Offline cache, device management, label designer, automation (migrations 025–027)

- Migration 025 adds device config and commands (delivered on check-in, acknowledged once); 026 adds `label_templates`; 027 adds `automation_endpoints` and `automation_deliveries`. They run automatically on API start; check the Render logs.
- The API process also runs the automation sender (retries with backoff, every few seconds). With several API instances each delivery is claimed with a row lock, so it is sent once.
- Privacy: handhelds keep a copy of company data in the browser (IndexedDB) for offline use; it is deleted on sign-out or when the server says the session ended. Use device lock or MDM on shared terminals.
- **Palmari senza rete** (migrazione: nessuna, tutto sul dispositivo):
  - Pagine: dopo il primo accesso online il palmare salva da solo tutte le schermate (ricevimento, stoccaggio, spostamento, prelievo, conteggio, ricerca) e i loro script; si può spegnere e riaccendere senza rete.
  - **PIN e blocco**: ogni persona imposta un PIN (4–8 cifre, non banale) dalla home del palmare; è salvato solo come hash salato sul dispositivo. Il palmare si blocca dopo `NEXT_PUBLIC_LOCK_MINUTES` minuti fermo (predefinito 5; `0` = mai), quando l'app resta nascosta altrettanto e a ogni riapertura. 5 PIN sbagliati: il dispositivo esce e cancella la copia salvata. Non è cifratura dei dati: per quella servono la cifratura del disco e il blocco schermo del dispositivo (o MDM).
  - **Riapertura offline**: se il server non risponde, il palmare riparte dall'ultima copia per la stessa persona che era entrata, solo sulle pagine `/handheld`, **solo se quella persona ha impostato il PIN** (che viene chiesto subito), per al massimo `NEXT_PUBLIC_OFFLINE_MAX_HOURS` ore dall'ultimo contatto col server (predefinito 72; `0` la spegne; letta alla compilazione del web). Appena torna la rete l'accesso viene verificato: se è scaduto torna il login e la copia è cancellata; le modifiche in coda restano e partono dopo un nuovo accesso della stessa persona.
  - **Cosa si può fare offline**: prelievo, conteggio, ricevimento, spostamento/stoccaggio, ricerca e, dove le schermate lo permettono, creare ordini, ASN, richieste di rettifica e resi, ricevere un reso, produrre kit, spostare/dividere/unire LPN e generare LPN. Ogni modifica va in coda con una **chiave anti-duplicato** (migrazione 056, tabella `request_keys`, conservata 30 giorni) o come valore assoluto: se la risposta si perde e il palmare rimanda, il server restituisce la prima risposta senza rifare il lavoro. Se il lavoro viene rifiutato la chiave non viene consumata e si può riprovare.
  - **Cosa si vede subito**: la riga prelevata non viene riproposta, la giacenza spostata non viene offerta due volte, un nuovo ordine/ASN/rettifica/reso compare in lista (in attesa), un LPN spostato è già nel nuovo posto. Per kit prodotti e LPN divisi/uniti/generati i numeri li assegna il server: compaiono dopo l'invio.
  - **Resta con la rete**: azioni che dipendono da un ordine appena creato offline (rilascio, allocazione, spedizione) – prima deve arrivare al server; numeri scelti dal dispositivo che nel frattempo un altro dispositivo ha usato (il server rifiuta: la modifica resta in elenco per essere corretta o scartata).
  - **Se il dispositivo non riesce a salvare** (memoria piena) l'app lo dice e non finge: non proseguire. Il palmare chiede al browser di non cancellare questi dati (`storage.persist`).
  - **Modifiche rifiutate** dal server al rientro (es. l'ordine è stato annullato nel frattempo) restano in elenco (icona nuvola) con "Riprova" e "Scarta"; non spariscono mai da sole. Un palmare spento dall'Admin mentre era offline viene rifiutato al rientro ("solo palmari registrati" è controllato dal server).
  - Rischio da conoscere: la copia sul dispositivo non è cifrata dall'app; chi apre il dispositivo "a basso livello" può leggerla. Usare blocco schermo/cifratura/MDM e uscire a fine turno.
- Task claims and skills are not enforced by the server; the hazmat rule is not enforced server-side.
- Automation: signing secret and inbound key are shown once and stored; losing them means removing and re-adding the endpoint. The server only calls https addresses, or http addresses in private ranges, and refuses loopback, link-local and cloud metadata addresses after resolving the name.

## Workflows, scale, 3PL and reporting (migrations 028–031)

Le migrazioni 028–031 partono da sole all'avvio dell'API: controllare nei log di Render che arrivino alla 031.

- **028 workflow**: regole configurabili dall'Admin (Impostazioni → Automation & workflows) applicate dal server su rettifiche di stock e su rilascio/spedizione ordini: richiedono un ruolo minimo, bloccano, o segnalano. Un blocco vince sui ruoli; vince il ruolo richiesto più alto. Le regole sono valutate dentro la transazione.
- **029 indici**: indici per le liste grandi. Inventario, ordini e registro si leggono a pagine con cursore (`limit`, `cursor`/`before`, ricerca `q`); senza `limit` restituiscono ancora tutto.
- **030 reportistica**: istantanee di fine giornata (UTC) costruite dal registro. Il processo API le crea all'avvio e ogni 30 minuti per i giorni mancanti (`snapshotWorker`); si possono forzare da Registro → Report. Stock a una data passata = ultima istantanea + movimenti successivi. Il valore usa il costo unitario attuale del prodotto. `GET /reports/reconcile` confronta il registro con lo stock attuale.
- **031 3PL**: `products.owner` (nome cliente, uguale a `orders.customer`), `client_terms` (tariffe proprie, vuoto = listino aziendale, scadenza minima in giorni per allocare), tariffe di stoccaggio nel listino, `users.portal_customer`, `invoice_storage_days` (un giorno di stoccaggio non si fattura due volte; annullando la fattura i giorni tornano liberi).
- **Portale clienti**: un utente con ruolo Viewer e "Customer portal login" vede solo `/portal` (merce, ordini, fatture e richiesta di ordine per i propri prodotti). Il server rifiuta ogni altra rotta (`403 portal_only`). Il cliente vede solo i propri prodotti; un ordine con prodotti di un altro cliente viene rifiutato.

### Prove di carico (una macchina, un Postgres locale)

`cd apps/api && npx tsx scripts/loadtest.ts --stock 100000 --orders 50000 --ledger 500000 --clients 20 --seconds 5` (database `wms_load`, una sola esecuzione per volta). Risultato misurato, 20 client in parallelo, 5 s per caso:

| Caso | req/s | p50 ms | p95 ms | p99 ms | errori |
|---|---|---|---|---|---|
| Pagina stock (500 righe) | 400 | 48 | 75 | 98 | 0 |
| Ricerca stock per prefisso SKU | 416 | 47 | 69 | 78 | 0 |
| Pagina ordini (200) | 415 | 48 | 65 | 74 | 0 |
| Ordini per stato + testo | 412 | 48 | 68 | 77 | 0 |
| Pagina registro (100) | 876 | 22 | 33 | 38 | 0 |
| Movimento di stock (500 righe diverse) | 851 | 23 | 31 | 38 | 0 |
| Movimento di stock (una riga calda) | 645 | 27 | 55 | 85 | 0 |

L'intera lista stock in una richiesta: 432 ms, 29,6 MB.

**Cosa NON dimostra**: API, generatore di carico e Postgres stanno sulla stessa macchina, senza rete; nessuna coda di messaggi, nessun partizionamento delle tabelle, nessun failover o replica. Il rate limit resta in memoria per istanza. Il frontend carica ancora tutta la lista stock all'avvio (≈30 MB a 100.000 righe): oltre qualche decina di migliaia di righe le schermate vanno paginate. Le cifre sono un ordine di grandezza per una singola istanza, non una garanzia per milioni di righe in produzione.


## Sicurezza: proxy, dati demo, stampa, intestazioni web

**Misurare `TRUST_PROXY`.** Il percorso è browser → Vercel (riscrittura `/api`) → host del backend → API. Il numero di passaggi non si deduce dal codice: va misurato. Dopo il deploy, da Admin, aprire `GET /api/diagnostics/client-ip` (da browser, già autenticati) e confrontare `resolvedIp` con il proprio indirizzo pubblico reale e `xForwardedFor` con la catena. Se `resolvedIp` è un indirizzo dell'infrastruttura (non il proprio), il numero è troppo basso (il limite di accessi è condiviso: sicuro ma grossolano); se mostra un valore che si può cambiare inviando una propria intestazione `X-Forwarded-For`, è troppo alto. Il valore giusto è quello in cui `resolvedIp` è il proprio indirizzo **e** non cambia forzando l'intestazione. Il blocco per account (5 errori) resta attivo in ogni caso.

**Dati demo in produzione.** Con `NODE_ENV=production` le variabili `SEED_DEMO_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_BIG` non creano nulla: all'avvio compare l'avviso `[startup] SEED_* variables are set but this is a production deployment…`. Per un'eccezione consapevole (demo temporanea) impostare anche `ALLOW_PRODUCTION_DEMO_SEED=I_UNDERSTAND_THIS_CREATES_DEMO_ACCOUNTS` e una password di 12+ caratteri, poi **rimuovere tutte** queste variabili. Mai usare password demo su dati reali.

**Stampa.** In produzione le etichette passano dal print agent (`tools/print-agent`), che sta nella rete del magazzino. Il server non apre connessioni verso indirizzi privati: in un host cloud un indirizzo come `10.x` è la rete interna dell'host, non quella del cliente. Una stampante senza agent risponde `409 server_printing_disabled`. Gli indirizzi stampante sono solo IPv4 privati scritti in modo canonico (niente nomi, niente `010.1.1.1`); l'agent rifiuta anche porte diverse da 9100/6101 (`PRINT_AGENT_PORTS`).

**Intestazioni e CSP** (`next.config.ts`, frontend). Se un print agent o Zebra Browser Print non è su `localhost`, aggiungere la sua origine in fase di build: `CSP_EXTRA_CONNECT_SRC="http://192.168.1.20:9100"`. Una violazione CSP compare in console come `violates the following Content Security Policy directive`.

**Rollback.** Tutte le modifiche sono nel codice: tornare al commit precedente su `main` e ridistribuire ripristina il comportamento di prima (inclusa la lettura di `TRUST_PROXY=1` come «fidati di tutto», che è la parte non sicura).

## Più siti e più aziende (migrazione 057)

**Trasferimenti tra siti** (`/site-transfers`): richiesto → in viaggio → ricevuto (o annullato).
- Alla spedizione la merce esce dall'origine con FEFO, mai quella bloccata o riservata; i lotti sono registrati e viaggiano con la merce (movimento "Inter-site out").
- Alla ricezione entra nella destinazione con lotto e scadenza (movimento "Inter-site in"); mancanti e danneggiati restano come differenza sul trasferimento.
- L'annullamento di un trasferimento in viaggio rimette la merce sugli scaffali di origine.
- Permessi: `transfer.create` (crea/spedisce/annulla, sito di origine) e `inbound.receive` (riceve, sito di destinazione). Chiavi di idempotenza come per le altre scritture. Eventi `transfer.shipped` / `transfer.received` per automazioni e webhook.

**Vista di rete** (`/network`): schede per sito, giacenza per sito (con merce in arrivo), suggerimenti di riequilibrio (minimo del prodotto contro disponibile + in arrivo per sito; donatore solo se ha più del minimo), riepilogo tra aziende.

**Più aziende, un solo accesso**: un account appartiene a una sola azienda; il collegamento (`account_links`, tabella senza accesso diretto, solo funzioni SECURITY DEFINER) unisce più account della stessa persona.
- Per collegare servono password dell'altro account (e codice TOTP se ha MFA) più la conferma di identità di chi collega. Una sola azienda per gruppo; account portale esclusi.
- Il cambio azienda crea una nuova sessione nell'altra azienda e chiude la vecchia. Rifiutato su sessioni legate a un dispositivo; se l'altro account ha MFA, la sessione corrente deve averlo superato.
- Ogni azienda mantiene dati e permessi propri.

**Palmare** (`/handheld/transfer-in`, tessera *Da altri siti*): elenca i trasferimenti in viaggio verso i siti dell'operatore, si conta quanto è arrivato (ricevuto / danneggiato), si scansiona lo scaffale e si registra l'arrivo. Funziona senza rete: l'elenco viene salvato sul dispositivo, la ricezione resta in coda con la sua chiave e parte al ritorno del segnale; un trasferimento già in coda non viene proposto due volte. Spedizione e ricezione dalla pagina Rete si mettono in coda allo stesso modo (avviso "Salvato su questo dispositivo"); creare o annullare un trasferimento richiede la rete.

**Schermata Trasferimenti**: scegliendo *Inter-warehouse* con il server collegato si crea un vero trasferimento tra siti (poi si spedisce e riceve dalla pagina Rete); il sito di origine sceglie da solo la merce (scadenza più vicina).

**Aziende con codici sito diversi dalla demo**: l'elenco dei siti arriva dal server (prima l'app presumeva WH-ATL/WH-DAL/WH-RNO e andava in errore con altri codici).

**Limiti noti**: la ricezione al palmare è per trasferimento intero (un solo scaffale per tutte le righe); dal palmare non si spedisce né si crea un trasferimento; la nuova coda offline copre solo spedizione e ricezione.

## Pagina di tracking per il cliente (migrazione 058)

Ogni spedizione può avere un link che il cliente finale apre **senza account**: `https://<app>/track/<id>.<segreto>`.

- **Dal personale** (permesso `ship.label`): in Spedizioni → Corrieri live, il pulsante *Link per il cliente* crea il link la prima volta, lo mostra, lo copia, lo manda per email al cliente, lo spegne/riaccende o lo sostituisce (il vecchio smette subito di funzionare). Azioni registrate nell'audit (`tracking.link_*`).
- **Cosa vede il cliente**: azienda, numero d'ordine, corriere, stato (etichetta creata → in viaggio → in consegna → consegnato; problema/reso/annullata), consegna prevista (data etichetta + giorni di transito), numeri di tracking con il link al sito del corriere, storico scansioni. **Mai** nome, via, telefono o email del destinatario: solo città e paese.
- **Aggiornamento**: la pagina chiede al corriere lo stato aggiornato al massimo ogni 10 minuti, quale che sia il numero di visitatori (uno solo interroga, gli altri leggono il dato salvato; se il corriere non risponde la pagina funziona con l'ultimo dato). Le spedizioni con etichetta manuale mostrano solo gli eventi presenti.
- **Email al cliente**: chi inserisce l'email sulla pagina riceve un messaggio a ogni nuovo stato (in viaggio, in consegna, consegnato, problema, reso) nella propria lingua; massimo 20 iscritti per spedizione; ogni email ha il link per disiscriversi. Servono `RESEND_API_KEY` e `MAIL_FROM` (senza, il link funziona ma le email non partono: l'interfaccia lo dice).
- **Sicurezza**: il segreto è casuale (24 byte), confrontato a tempo costante; link sbagliato → 404, spento → 403; risposte `no-store`, `noindex`, `no-referrer`; l'iscrizione ha il limite di richieste degli endpoint pubblici sensibili; la risoluzione del link passa da una funzione SECURITY DEFINER, senza accesso diretto alle tabelle.
- **Limiti noti**: il link non parte da solo alla creazione dell'etichetta (lo si manda dal pulsante); non c'è ancora personalizzazione di logo/colori né SMS; l'orario previsto è una stima, non quella del corriere.
