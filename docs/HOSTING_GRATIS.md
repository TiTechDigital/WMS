# Hosting gratuito per provare il WMS

Tre servizi gratuiti, nessuna carta richiesta in genere (**controlla i limiti sul sito di ciascuno: cambiano spesso**).

| Parte | Servizio | A cosa serve |
|---|---|---|
| Database | **Neon** (Postgres gratuito) | i dati veri: giacenza, ordini, utenti |
| Backend | **Render** (web service gratuito) | `apps/api`, usa `render.yaml` |
| Frontend | **Vercel** (piano Hobby) | l'app web, inoltra `/api/*` al backend |

## Limiti da conoscere (sono quelli del piano gratuito, non del WMS)
- **Render gratuito si addormenta** dopo circa 15 minuti senza richieste; la prima richiesta dopo impiega 30–60 secondi.
- I dati su Neon gratuito sono limitati (circa 0,5 GB) e il database si sospende da solo quando inattivo.
- Il canale in tempo reale (SSE) può essere interrotto dai servizi gratuiti: l'app si riconnette e ricarica da sola.
- Vercel Hobby è per uso **non commerciale**. Va bene per provare, non per un uso aziendale vero.
- Nessun backup automatico garantito: **non metterci dati reali**.

## Passi (circa 20 minuti)
1. **Neon**: crea un progetto, copia la stringa di connessione **diretta** (non quella «pooled»: il tempo reale usa `LISTEN`). L'estensione `btree_gist` viene creata dalle migrazioni.
2. **Render**: «New → Blueprint», scegli questo repository (`render.yaml`). Imposta:
   - `DATABASE_URL`: la stringa diretta del ruolo di esecuzione limitato, come descritto nella [guida al deploy](../security/phase-2/deployment-guide.md);
   - `MIGRATION_DATABASE_URL`: la stringa diretta del proprietario dello schema;
   - `SEED_DEMO_PASSWORD`: una password di almeno 12 caratteri (crea l'azienda `demo` con utenti `viewer@demo.test`, `operator@demo.test`, `supervisor@demo.test`, `manager@demo.test`, `admin@demo.test` **solo se il database è vuoto**);
   - `ALLOWED_ORIGINS`: l'indirizzo Vercel del passo 3 (puoi metterlo dopo e riavviare).
   Annota l'indirizzo, es. `https://stokka-api.onrender.com`; `…/health` deve rispondere `{"ok":true}`.
3. **Vercel**: importa lo stesso repository. Variabili: `NEXT_PUBLIC_API_MODE=1` e `API_URL=<indirizzo Render>`. Dopo il deploy torna su Render e metti l'indirizzo Vercel in `ALLOWED_ORIGINS`.
4. Apri l'indirizzo Vercel: azienda `demo`, e-mail `manager@demo.test`, la password scelta.

## Per passare a un uso vero
Piani a pagamento (o un VPS), backup giornalieri verificati con `apps/api/scripts/restore-check.sh`, dominio proprio e le altre voci di `docs/OPERATIONS.md`. Non cambia il codice: cambiano solo le variabili d'ambiente.

## Tenere sveglio il backend gratuito (UptimeRobot)
Il servizio gratuito di Render si addormenta dopo circa 15 minuti. Un monitor che lo chiama ogni 5 minuti lo tiene sveglio.
- Crea un monitor **HTTP(s)** su `https://<indirizzo del backend>/ping`, intervallo 5 minuti.
- Usa `/ping` e **non** `/health`: `/ping` non tocca il database, quindi Neon può sospendersi quando nessuno usa l'app e non consuma le sue ore gratuite. `/health` serve per controllare che anche il database risponda (per esempio un secondo monitor più lento, ogni 30 minuti o a mano).
- Il piano gratuito di Render ha un limite mensile di ore di istanza; un solo servizio acceso sempre sta appena dentro. Controlla il limite attuale sul sito.

## Email (Resend)
Il backend invia email con Resend: "password dimenticata" e un'email di prova per l'Admin.
1. Su Render, in **Environment**, aggiungi `RESEND_API_KEY` (la chiave la incolli solo lì, mai in chat o nel codice).
2. Finché non verifichi un dominio su Resend, Resend consegna **solo all'email con cui hai creato l'account Resend**, e solo da `onboarding@resend.dev`. Per questo imposta `MAIL_REDIRECT_TO` con quell'indirizzo: ogni email viene consegnata lì, con "[for destinatario]" nell'oggetto.
3. Imposta `APP_URL` con l'indirizzo del sito (per esempio `https://wms.titechdigital.it`): è il link che compare nelle email.
4. Per avere un Admin con la tua email vera, aggiungi `SEED_ADMIN_EMAIL`. Al riavvio crea l'utente (stessa password di `SEED_DEMO_PASSWORD`).
5. Prova: accedi come quell'Admin e chiama l'invio di prova, oppure usa "Forgot your password?" nella pagina di accesso (azienda `demo`).
6. Con il dominio verificato su Resend: imposta `MAIL_FROM` con un indirizzo di quel dominio (es. `Stokka <noreply@titechdigital.it>`) e **rimuovi** `MAIL_REDIRECT_TO` da Render, altrimenti tutte le mail continuano ad andare a un solo indirizzo.

## Dati di prova grandi
Con `SEED_BIG=1` il backend, al primo avvio dopo la creazione dell'azienda demo, carica un anno di attività: circa 1.200 prodotti, 2.400 ubicazioni, 3.000 righe di giacenza con lotti e scadenze, 12.000 movimenti, 4.000 ordini in tutti gli stati e consegne dei fornitori. Parte una volta sola (resta segnato nel registro) e può restare attivo. Occupa circa 30 MB sui 500 MB gratuiti di Neon.
Variabili opzionali: `SEED_BIG_PRODUCTS`, `SEED_BIG_ORDERS`. Da terminale: `npm run seed:big --prefix apps/api` con `DATABASE_URL` impostato.
