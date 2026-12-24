# Installare Semaforo

Semaforo gira accanto all'ERP, sullo stesso server: un container, un file di dati, nessun database da gestire. Servono Docker, circa 200 MB di memoria e 1,5 GB liberi sul disco.

## 1. Il programma
Copia la cartella `apps/semaforo` sul server ed entra nella cartella:
```
sudo PRICE=150 ./deploy/install.sh
```
Crea la chiave in `/opt/semaforo/key`, avvia Semaforo su `127.0.0.1:4310` (da fuori non si raggiunge) e prepara la copia di ogni notte. `PRICE` è il canone mensile mostrato accanto alle perdite evitate: senza, la frase non compare. Aggiungi `GUARANTEE=1` solo se il contratto dice che un mese in cui ha evitato meno del canone non si paga: la pagina lo scrive al titolare.

## 2. L'indirizzo
In Caddy, dentro l'indirizzo dell'ERP, aggiungi il blocco `@semaforo` che trovi in `deploy/cloud/Caddyfile.erp` di TiTechERP, poi ricarica Caddy. Controllo: `https://<erp>/semaforo/` deve rispondere «Semaforo è chiuso».

## 3. Il collegamento
```
sudo ./deploy/connect_erp.sh https://<erp>/semaforo "Nome Azienda"
```
La chiave passa da un programma all'altro senza comparire sullo schermo. Poi nell'ERP: Impostazioni Semaforo, **Manda tutto adesso**. Dai il ruolo *Responsabile Semaforo* a chi può vedere i margini: gli altri vedono solo il colore e il consiglio.

Per la pagina «Posso?», nelle stesse impostazioni attiva **Manda cassa e scadenze**: solo dopo averlo chiesto al titolare, perché chi apre Semaforo vede il saldo.

Quando aggiorni, prima Semaforo e poi l'ERP: una versione vecchia di Semaforo rifiuta la cassa.

## Aggiornare
Lo stesso comando del punto 1, dalla nuova cartella. Prima fa una copia dei dati; se la nuova versione non parte, rimette in funzione quella di prima.

## Copie e ripristino
Ogni notte alle 2:30 una copia controllata in `/opt/semaforo/copies`, le ultime 14. Per averle anche fuori dal server: `echo nome-del-bucket | sudo tee /opt/semaforo/bucket` (S3).

Per ripristinare:
```
sudo docker stop semaforo
sudo rm -f /opt/semaforo/data/semaforo.db-wal /opt/semaforo/data/semaforo.db-shm
sudo install -o 1000 -g 1000 -m 600 /opt/semaforo/copies/<copia>.db /opt/semaforo/data/semaforo.db
sudo docker start semaforo
```
Ordini e consegne tornano comunque dall'ERP con **Manda tutto adesso**: dalla copia servono i costi scritti dal titolare e il conto delle perdite evitate.

## Un altro cliente sullo stesso server
`NAME`, `HOME_DIR`, `PORT` e `BASE` si possono cambiare: ogni azienda ha la sua chiave, il suo file e il suo container.
