# Checklist: prima del primo cliente e prima di ogni cliente

Segna ogni voce solo dopo averla **verificata**, non solo configurata. Dove una voce dice "non provato", è un rischio noto, non un'omissione.

---

## A. Una volta sola, prima del primo cliente (piattaforma)

### A1. Ambiente di produzione
- [ ] Backend (Render) e web (Vercel) raggiungibili; `/health` risponde.
- [ ] `NEXT_PUBLIC_API_MODE=1` e `API_URL` impostati sul web (letti in fase di build). Altrimenti l'app gira sui dati demo.
- [ ] `NODE_ENV=production`, cookie sicuri attivi, `APP_URL` e `ALLOWED_ORIGINS` corretti.
- [ ] Database: l'app gira con il ruolo ristretto `wms_app` (`DATABASE_URL`) e le migrazioni con il proprietario (`MIGRATION_DATABASE_URL`). **Verifica:** i 7 test di `rls.test.ts` che falliscono in locale devono passare contro il database reale; sono la prova che un cliente non vede i dati di un altro.
- [ ] Piano del database e del backend **non gratuito/che si addormenta** per i clienti paganti (cold start, limiti di connessioni).
- [ ] `EDGE_SECRETS` (API) e `EDGE_SECRET` (web) impostati; `EDGE_ENFORCE=1` solo dopo aver puntato gli agenti di stampa all'URL `/api`.
- [ ] `TRUST_PROXY` coerente con la catena di proxy, altrimenti i limiti di richieste vedono l'IP sbagliato.

### A2. Sicurezza
- [ ] `MFA_ENABLED=1`; ogni Admin con secondo fattore attivo.
- [ ] Palmari: ogni operatore ha impostato il PIN; cifratura del disco e blocco schermo (o MDM) attivi sui dispositivi.
- [ ] `EDI_SECRET_KEY` impostata (32 byte, hex o base64) **e custodita fuori dal sistema**: se si perde, password SFTP e chiavi AS2 salvate non sono recuperabili.
- [ ] Nessun segreto nel repo; chiavi AI (`GROQ_API_KEY`) e `RESEND_API_KEY` solo nelle variabili d'ambiente.
- [ ] Risorse demo e account di test rimossi o disattivati dall'ambiente di produzione.
- [ ] Limiti: `RATE_LIMIT_MAX`, `RATE_LIMIT_LOGIN_MAX`, `API_KEY_RATE_LIMIT` rivisti per il traffico atteso.

### A3. Posta
- [ ] `RESEND_API_KEY` e `MAIL_FROM` con dominio verificato. **Prova:** "password dimenticata" arriva davvero in una casella esterna (non finisce in spam). Senza chiave non parte nessuna email.
- [ ] `MAIL_REDIRECT_TO` **non** impostato in produzione (serve solo a dirottare le email in test).

### A4. Backup e ripristino
- [ ] `apps/api/scripts/backup.sh` pianificato ogni notte, copie **fuori** dal provider del database.
- [ ] `restore-check.sh` eseguito almeno una volta e poi ogni mese. Un backup mai ripristinato non è un backup.
- [ ] Il backup logico può perdere fino a 24 ore: per un cliente ad alto volume serve PITR/WAL del provider.
- [ ] Deciso e scritto: quanto tempo servono per ripristinare (RTO) e quanto dato si accetta di perdere (RPO).

### A5. Monitoraggio
- [ ] Monitor esterno su `/ping` (non sveglia il database) e su `/health`.
- [ ] Avvisi su errori 5xx, coda webhook in errore, messaggi EDI in stato "Failed/Rejected".
- [ ] Qualcuno riceve gli avvisi e sa cosa fare; orario di reperibilità dichiarato al cliente.

### A6. Legale e commerciale
- [ ] Contratto/ToS, trattamento dati (DPA) e informativa privacy: dati dei clienti dei tuoi clienti sono dati personali.
- [ ] Sub-fornitori elencati (hosting, email, AI) e dove stanno i dati (UE?).
- [ ] Prezzi, SLA, cosa è incluso (EDI, API, stampanti) e cosa è a progetto.
- [ ] Procedura di uscita: come il cliente esporta i suoi dati se se ne va.

### A7. Verifiche automatiche, prima di ogni rilascio
- [ ] Test API (`apps/api`, `npx vitest run`), test frontend (`npx vitest run tests/unit`), e2e Playwright (include i controlli di accessibilità WCAG).
- [ ] Il deploy su Render parte e `npx tsx src/server.ts` si avvia (le dipendenze usate dal codice condiviso devono stare in `apps/api/package.json`).
- [ ] Migrazioni applicate senza errori nei log di avvio.

---

## B. Per ogni nuovo cliente

### B1. Raccolta informazioni (prima di toccare il sistema)
- [ ] Ragione sociale, referente, chi sarà Admin.
- [ ] Siti/magazzini: nome, codice, indirizzo, quanti.
- [ ] Modello: magazzino proprio o **3PL** (più clienti finali con prodotti propri e fatturazione).
- [ ] Volumi: righe d'ordine al giorno, referenze, posizioni, utenti contemporanei.
- [ ] Integrazioni richieste: TiTechERP, API/webhook, EDI (con quali catene), corrieri, stampanti, terminali.
- [ ] Fatturazione: listino, periodicità, IVA.
- [ ] Data di avvio e **piano di ritorno** (cosa fanno se il primo giorno non va).

### B2. Creazione e accessi
- [ ] Azienda creata (solo il proprietario del database può creare aziende) e sito/i configurati.
- [ ] Admin creato; **secondo fattore attivo** al primo accesso.
- [ ] Utenti con il ruolo minimo necessario (Viewer, Operator, Supervisor, Manager, Admin). Schermate extra o nascoste solo se serve.
- [ ] Operatori su palmare: dispositivi registrati; valutare "Operatori solo da dispositivo registrato".
- [ ] **Prova di isolamento:** accedi con un utente del cliente e conferma che non vede dati di altri clienti.

### B3. Dati di base
- [ ] Prodotti: SKU, nome, **barcode/GTIN** (unico per prodotto), pesi, dimensioni, scorte min/max, tipo di stoccaggio (ambiente, freddo, pericolosi, alto valore), proprietario (3PL).
- [ ] Ubicazioni: mappa del magazzino, tipi (picking, pallet…), capacità e limiti (peso, volume, altezza). Verifica con la funzione di slotting.
- [ ] Fornitori e clienti; indirizzi di consegna.
- [ ] Giacenza iniziale caricata come "Opening balance" e **riconciliata con il conteggio fisico** (campione, poi inventario completo).
- [ ] Import da CSV: controlla l'anteprima validata e dopo l'import confronta i totali con il file di origine.

### B4. Regole operative
- [ ] Regole di allocazione (FEFO per scadenze), riordino, wave, avvisi.
- [ ] Flussi di approvazione/workflow dove il cliente li richiede.
- [ ] Banchine e appuntamenti (se usa il piazzale): finestre, tempo gratuito di sosta, regole di ritardo.
- [ ] Tariffe/listino di fatturazione e, per il 3PL, tariffe per cliente.

### B5. Etichette e documenti
- [ ] Nel Designer: etichetta pallet, ubicazione, ricevimento, articolo; packing slip e DDT con logo e dati legali del cliente.
- [ ] **Stampa di prova sulla stampante reale** (Zebra o altra) con il suo rotolo: dimensioni, lettura dei codici con lo scanner vero, luminosità. *Non provato su stampante reale finora.*
- [ ] Stampa del DDT/packing slip dal browser e controllo in PDF.
- [ ] Agente di stampa installato se serve stampa di rete; punta all'URL `/api` dell'app web.

### B6. Integrazioni, solo quelle del cliente

**TiTechERP**
- [ ] Collegamento fatto (Impostazioni → Integrazioni) e abbinato al sito giusto.
- [ ] Ordine di prova ERP → Stokka; spedizione in Stokka → ritorno nell'ERP. Un SKU sconosciuto deve dare errore chiaro, non perdersi.

**API e webhook**
- [ ] Chiavi con **solo i permessi necessari**, sito limitato dove ha senso, scadenza dove ha senso. Il segreto si vede una volta sola: consegnalo per un canale sicuro.
- [ ] Il cliente ha il file OpenAPI (`/v1/openapi.json`) e l'indirizzo base.
- [ ] Prova: ordine creato via API con `Idempotency-Key` ripetuto due volte → un solo ordine.
- [ ] Webhook: l'URL del cliente è HTTPS pubblico; il cliente **verifica la firma** (`x-stokka-signature`, calcolata su `timestamp.corpo`) e rifiuta timestamp vecchi. Prova "Invia test" e un evento reale; prova a spegnere il ricevitore e vedere i tentativi ripetuti e "Invia di nuovo".

**EDI (vedi anche `EDI-primo-cliente.md`)**
- [ ] Guida di implementazione del partner ricevuta e letta; versione, messaggi, canale, GLN confermati per iscritto.
- [ ] Partner configurato; "Prova il canale" verde.
- [ ] SFTP: **impronta della chiave del server verificata fuori banda** (non copiata alla cieca dal primo collegamento). AS2: certificati scambiati, scadenze annotate (il certificato generato dura 3 anni).
- [ ] Prodotti: GTIN corretti; cartoni e codici articolo del partner in "Codici prodotto".
- [ ] Ordine di test → spedizione → DESADV validato dal partner. Ripeti per ORDRSP/INVOIC/RECADV se previsti.
- [ ] Cosa succede quando il partner rifiuta: chi guarda il registro messaggi e ogni quanto.
- [ ] Il partner manda lo **stesso messaggio due volte**: non deve creare un secondo ordine.

**Corrieri e spedizioni**
- [ ] Credenziali del corriere (account del cliente), tariffe, servizi.
- [ ] Etichetta di prova per ogni corriere usato; tracking che si aggiorna.

### B7. Prova generale (prima dell'avvio)
Fai un giro completo con dati reali del cliente, con le persone del cliente:
- [ ] Ricevimento: ASN → ricevimento → messa a stock → etichetta pallet.
- [ ] Ordine → allocazione → prelievo (palmare) → spedizione → documento.
- [ ] Un ordine corto (stock insufficiente), un annullo, un reso.
- [ ] Rettifica e conteggio ciclico; la giacenza torna.
- [ ] Fattura del periodo di prova controllata a mano.
- [ ] **Controllo contabile:** giacenza per prodotto = somma del libro movimenti (il sistema ha il controllo del ledger; usalo).
- [ ] Prestazioni con il volume reale (liste di ordini, ricerca, import grandi).
- [ ] **Prova offline sul palmare vero**: accedi online, apri ogni schermata una volta, metti in modalità aereo, spegni e riaccendi il palmare, poi preleva, conta, ricevi e sposta. Riattiva la rete: l'icona nuvola si svuota e le giacenze tornano giuste. Prova anche: il PIN (impostarlo, sbagliarlo 5 volte, blocco dopo inattività), uno scanner Bluetooth/wedge, la scadenza (`NEXT_PUBLIC_OFFLINE_MAX_HOURS`, `NEXT_PUBLIC_LOCK_MINUTES`) e il rinvio dopo rete instabile (nessun ordine/ricezione doppia).
- [ ] Accessibilità e lingua: italiano (o albanese) corretto nelle schermate che usano.

### B8. Avvio
- [ ] Data/ora scelta lontana dai picchi; persona di Stokka raggiungibile durante il primo giorno.
- [ ] Formazione breve per ruolo (operatori, supervisori, admin) e una pagina di istruzioni.
- [ ] Backup manuale subito prima dell'avvio.
- [ ] Finestra di "doppia registrazione" o piano di ritorno concordato.

### B9. Dopo l'avvio
- [ ] Primo giorno: controlla errori, coda webhook, registro EDI, audit.
- [ ] Prima settimana: riconcilia giacenza (campione), controlla ordini fermi, parla con gli operatori.
- [ ] Entro un mese: rivedi regole, tariffe e permessi; ripristino di prova dal backup.
- [ ] Calendario scadenze: certificati AS2, chiavi API con scadenza, rinnovi.

---

## C. Se qualcosa va storto

| Sintomo | Dove guardare |
|---|---|
| "Non arrivano le email" | `RESEND_API_KEY`, dominio verificato, spam |
| Un utente vede dati altrui | **Fermarsi e trattarlo come incidente**: isolamento RLS, ruolo `wms_app` |
| Webhook non consegnati | Impostazioni → Automazione → Eventi recenti; URL, firma, "Invia di nuovo" |
| Ordine EDI rifiutato | Impostazioni → EDI → Messaggi recenti → "Vedi"; motivo nel messaggio (prodotto sconosciuto, partner spento…) |
| AS2 non funziona | "Prova il canale": scadenza e corrispondenza certificato/chiave; `openssl` presente sul server |
| SFTP non si collega | Impronta del server, utente, cartelle; "Sync ora" |
| Giacenza non torna | Libro movimenti, rettifiche, conteggi; non correggere il database a mano |
| Troppe richieste (429) | `API_KEY_RATE_LIMIT`, `RATE_LIMIT_MAX`; contatori nel database |

## D. Rischi noti non ancora chiusi
- Stampa su **stampante Zebra reale** non provata.
- EDI con un **partner reale** non provato: ORDRSP/INVOIC/RECADV seguono lo standard, non la guida di un partner; AS2/SFTP provati solo contro controparti simulate.
- AS2 in uscita richiede ricevuta sincrona.
- Proxy `<sito>/api/...` su Vercel e `openssl` su Render da verificare al primo collegamento.
- I 7 test `rls.test.ts` falliscono nell'ambiente locale: vanno eseguiti sul database reale.

## Più siti / più aziende
- [ ] Creare, spedire e ricevere un trasferimento tra due siti reali; controllare giacenza, lotti, scadenze e differenze.
- [ ] Annullare un trasferimento in viaggio e verificare che la merce torni all'origine.
- [ ] Collegare due aziende dello stesso utente (con e senza MFA), cambiare azienda e scollegare.
- [ ] Verificare che un utente senza accesso al sito di destinazione non possa ricevere.

## Pagina di tracking per il cliente
- [ ] Con un'etichetta reale: creare il link, aprirlo da un telefono senza accesso, controllare stato e storico.
- [ ] Verificare che non compaiano via, nome, telefono né email del destinatario.
- [ ] Iscrivere un'email vera e controllare il messaggio al cambio di stato e il link per disiscriversi (serve Resend configurato).
- [ ] Spegnere il link e verificare il messaggio; sostituirlo e verificare che il vecchio non funzioni.
- [ ] Controllare che il dominio dell'app (`APP_URL`) sia quello giusto: i link nelle email partono da lì.
- [ ] Palmare: ricevere un trasferimento da un altro sito (tessera *Da altri siti*), anche con il wifi spento, e controllare che parta al ritorno della rete.
- [ ] Con un'azienda i cui siti hanno codici propri (non WH-ATL…): dashboard, magazzino, picking, impostazioni si aprono senza errori.
