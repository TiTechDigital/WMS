# EDI: cosa fare quando arriva il primo cliente

## Cos'è il DESADV
Il DESADV è l'**avviso di spedizione** in EDIFACT. Quando spedisci un ordine arrivato via EDI, Stokka lo genera da solo e lo mette in coda per il partner. Parte via API, SFTP o AS2, secondo il canale configurato per quel partner.

## Prima di cominciare
- Su Render imposta `EDI_SECRET_KEY` (32 byte, esadecimale o base64). Senza, password e chiavi private di SFTP/AS2 non si salvano.
- Se il cliente userà AS2, ricordati che i suoi messaggi arrivano a `https://<tuo-server>/edi/as2`.

## Passi

### 1. Chiedi la guida di implementazione
Si chiama "EDI implementation guide" o "specifiche EDI fornitori". Ogni catena ne ha una. Ti serve per:
- versione dei messaggi (D.96A o D.01B)
- quali messaggi vuole (di solito ORDERS in ingresso e DESADV in uscita; a volte ORDRSP, INVOIC, RECADV)
- canale: SFTP, AS2 o API
- gli identificativi (GLN) suoi e tuoi
- codici obbligatori e numerazione dei pallet (SSCC)

### 2. Configura il partner
Impostazioni → Integrazioni → EDI → **Aggiungi partner**:
- id loro e nostri (GLN)
- sito che riceve gli ordini e nome cliente sugli ordini
- messaggi da inviare (ORDRSP, DESADV, INVOIC, CONTRL)
- canale: SFTP (server, utente, **impronta della chiave del server**, cartelle, password o chiave), AS2 (id, indirizzo, loro certificato; "Crea il nostro certificato" e dallo a loro) oppure API
- riquadro **Formato**: versione, unità, tipo di codice prodotto, ripetizione del loro codice articolo
- poi **Prova il canale**

### 3. Mappa i prodotti
- Se ordinano per GTIN, il GTIN va nel campo barcode del prodotto.
- Se ordinano cartoni o con il loro codice articolo: **Codici prodotto** (es. GTIN cartone → SKU × 12). Il DESADV risponde poi in cartoni con il loro GTIN.

### 4. Ordine di prova (certificazione)
1. Il retailer manda un ordine di test.
2. Tu lo spedisci in Stokka (alloca, prelievo, spedisci).
3. Stokka genera il DESADV e lo invia.
4. Il retailer lo valida. Se rifiuta qualcosa, il suo messaggio di errore dice cosa cambiare: di solito basta il profilo del partner; se manca un campo obbligatorio va aggiunto nel codice.

## Messaggi supportati
| Messaggio | Direzione | Quando |
|---|---|---|
| ORDERS | in | ordine del cliente, crea l'ordine |
| ORDRSP | out | ordine accettato o rifiutato (opzionale) |
| DESADV | out | ordine spedito |
| INVOIC | out | fattura emessa a un cliente-partner (opzionale) |
| RECADV | in | il cliente conferma cosa ha ricevuto; le differenze generano l'evento `edi.recadv` |
| CONTRL | in/out | conferma sintattica |

## Limiti da conoscere
- ORDRSP, INVOIC e RECADV seguono lo standard EANCOM, non la guida di un partner specifico: vanno validati col primo cliente.
- Per i nostri invii AS2 chiediamo la ricevuta sincrona; i partner solo asincroni non sono gestiti in uscita.
- Non provato con un partner reale né su Vercel/Render: SFTP e AS2 sono testati contro controparti simulate in locale.
