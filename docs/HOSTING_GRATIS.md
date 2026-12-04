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
   - `DATABASE_URL`: la stringa di Neon;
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
