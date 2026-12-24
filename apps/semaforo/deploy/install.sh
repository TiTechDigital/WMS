#!/usr/bin/env bash
# Installs or updates Semaforo on a server with Docker. Run it from the program's folder:   sudo ./deploy/install.sh
# Everything lives in /opt/semaforo: key (the secret shared with the ERP), data/ (one file), copies/ (nightly copies).
# Running it again updates the program: a copy of the data first, then the new version; if that does not start, the old one comes back.
#
# env:  PRICE (euro per month shown next to the losses avoided, optional)   GUARANTEE (1 only if the contract says that a month
#       which saved less than its price is not paid; 0 to take it away)   BASE (/semaforo)   PORT (4310)   HOME_DIR (/opt/semaforo)
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
HOME_DIR=${HOME_DIR:-/opt/semaforo}; BASE=${BASE-/semaforo}; PORT=${PORT:-4310}; NAME=${NAME:-semaforo}; TAG=$(date +%Y%m%d%H%M%S); KEEP=14
SRC=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
[ -f "$SRC/server/main.ts" ] || { echo "Run it from Semaforo's own folder."; exit 1; }
[ "$(df -BM --output=avail / | tail -1 | tr -dc 0-9)" -ge 1500 ] || { echo "STOP: less than 1.5 GB free on the disk. Nothing was changed."; exit 1; }

umask 077
install -d -m 755 "$HOME_DIR"; install -d -m 700 -o 1000 -g 1000 "$HOME_DIR/data" "$HOME_DIR/copies"
[ -s "$HOME_DIR/key" ] || { openssl rand -hex 32 > "$HOME_DIR/key"; echo "New key written to $HOME_DIR/key"; }
chown 1000:1000 "$HOME_DIR/key"; chmod 400 "$HOME_DIR/key"
# The price stays the same on an update unless a new one is given.
[ -n "${PRICE:-}" ] && echo "$PRICE" > "$HOME_DIR/price"
PRICE=$(cat "$HOME_DIR/price" 2>/dev/null || echo 0)
[ -n "${GUARANTEE:-}" ] && echo "$GUARANTEE" > "$HOME_DIR/guarantee"
GUARANTEE=$(cat "$HOME_DIR/guarantee" 2>/dev/null || echo 0)

if [ -z "${IMAGE:-}" ]; then
  echo "1/4 Building"; docker build -q -t "semaforo:$TAG" "$SRC" >/dev/null
else docker tag "$IMAGE" "semaforo:$TAG"; fi

RUNNING=$(docker ps -q -f "name=^$NAME\$")
if [ -n "$RUNNING" ]; then echo "2/4 Copy of the data"; docker exec "$NAME" node server/backup.ts /data/semaforo.db /copies "$KEEP"; else echo "2/4 First installation"; fi

echo "3/4 Starting"
docker rm -f "$NAME-old" >/dev/null 2>&1 || true
if docker inspect "$NAME" >/dev/null 2>&1; then docker stop -t 15 "$NAME" >/dev/null; docker rename "$NAME" "$NAME-old"; fi
answers() { for _ in $(seq 1 20); do curl -fsS -m 3 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
back() {
  docker logs --tail 20 "$NAME" 2>&1 || true
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  if docker inspect "$NAME-old" >/dev/null 2>&1; then docker rename "$NAME-old" "$NAME"; docker start "$NAME" >/dev/null; docker rmi "semaforo:$TAG" >/dev/null 2>&1 || true
    if answers; then echo "STOP: the new version did not start. The old one is running again."; else echo "STOP: the new version did not start, and the old one does not answer either: docker logs $NAME"; fi
  else echo "STOP: Semaforo did not start."; fi
  exit 1
}
docker run -d --name "$NAME" --restart unless-stopped -p "127.0.0.1:$PORT:4310" \
  --read-only --tmpfs /tmp:size=256m --cap-drop ALL --security-opt no-new-privileges --memory 768m --pids-limit 100 \
  --log-opt max-size=10m --log-opt max-file=3 \
  -v "$HOME_DIR/data:/data" -v "$HOME_DIR/copies:/copies" -v "$HOME_DIR/key:/run/semaforo.key:ro" \
  -e SEMAFORO_KEY_FILE=/run/semaforo.key -e "SEMAFORO_BASE=$BASE" -e "SEMAFORO_PRICE=$PRICE" -e "SEMAFORO_GUARANTEE=$GUARANTEE" "semaforo:$TAG" >/dev/null || back
answers || back

echo "4/4 Nightly copy"
install -m 755 "$SRC/deploy/backup.sh" "$HOME_DIR/backup.sh"
printf 'SHELL=/bin/bash\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin\n30 2 * * * root NAME=%s KEEP=%s HOME_DIR=%s %s/backup.sh >> /var/log/%s-backup.log 2>&1\n' "$NAME" "$KEEP" "$HOME_DIR" "$HOME_DIR" "$NAME" > "/etc/cron.d/$NAME"; chmod 644 "/etc/cron.d/$NAME"
docker rm -f "$NAME-old" >/dev/null 2>&1 || true
# The newest three versions stay on the disk.
docker images semaforo --format '{{.Tag}}' | grep -E '^[0-9]{14}$' | sort -r | tail -n +4 | xargs -r -I{} docker rmi "semaforo:{}" >/dev/null 2>&1 || true
echo "OK: Semaforo answers on 127.0.0.1:$PORT$BASE. Next: deploy/README.md, step 2."
