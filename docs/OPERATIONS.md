# Operations: far girare il backend

## Variabili d'ambiente (backend, `apps/api`)

| Variabile | Significato | Valore consigliato in produzione |
|---|---|---|
| `DATABASE_URL` | Connessione Postgres 16 | utente con soli permessi sul proprio database |
| `PORT` | Porta del backend | 4000 |
| `NODE_ENV` | `production` attiva i cookie `Secure` e l'header HSTS | `production` |
| `ALLOWED_ORIGINS` | Origini ammesse per le richieste che modificano dati, separate da virgola | l'indirizzo pubblico del frontend |
| `TRUST_PROXY` | `1` se il backend sta dietro a un proxy o al frontend: l'indirizzo del client viene da `X-Forwarded-For`. **Senza, tutti gli utenti condividono un solo indirizzo e il limite di accessi scatta per tutti** | `1` dietro proxy |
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
