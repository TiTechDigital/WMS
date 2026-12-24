# Semaforo

Dice se un ordine o un cliente fa guadagnare davvero, prima che l'ordine venga confermato. Al margine sulla merce toglie il lavoro di magazzino, il corriere, i resi e l'attesa per essere pagati.

- **Nell'ordine** (TiTechERP): rosso, giallo o verde, con un consiglio pratico («Arriva almeno a 40 € di merce»). Le cifre le vede solo il titolare.
- **La pagina del titolare**: dove va il guadagno, clienti in perdita, da dove iniziare, prova di un trasporto a carico del cliente, perdite evitate.
- **Posso?**: prendere un cliente, assumere, fare uno sconto, comprare uno stock. Verde, giallo o rosso guardando soldi, ore di magazzino e cassa, con cosa cambiare. Quello che non si sa viene detto e non vale mai come un sì.
- **Il lunedì**: la settimana scorsa in poche righe, per e-mail.
- **Senza ERP**: `dist/semaforo.html` si apre dal computer, legge un Excel o CSV e prepara il rapporto. I dati non escono dal browser.

Programma scritto da zero da TiTech Digital, separato dall'ERP: comunicano solo in rete, con chiamate firmate. Nell'ERP (GPL) c'è soltanto il collegamento, `erpnext_integrations/semaforo.py`.

| Cartella | Contenuto |
| --- | --- |
| `src/` | il calcolo, uguale nella pagina e nel servizio; importi in centesimi interi |
| `web/` | la pagina, un solo file HTML dopo `npm run build` |
| `server/` | il servizio: Fastify e un file SQLite per azienda |
| `deploy/` | installazione, copie, collegamento all'ERP: [guida](deploy/README.md) |

```
npm ci
npm test                # calcolo, importazione, servizio
npm run test:browser    # pagina e servizio in un browser vero
npm run build
```

Per «Posso?» la cassa e le scadenze arrivano dall'ERP (solo totali, solo se l'amministratore lo permette), le ore da TiTech HR, i minuti di prelievo da Stokka. Il titolare può scrivere un numero suo al posto di ognuno. Il calcolo è in `src/position.ts` (dove sta l'azienda oggi) e `src/ask.ts` (le quattro risposte).

Una perdita evitata si conta solo se l'ordine rosso è stato fermato alla conferma, o è rimasto rosso almeno 15 minuti, e poi è stato corretto e confermato: si conta fino a zero, mai il guadagno in più.
