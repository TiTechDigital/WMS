#!/usr/bin/env bash
# A checked copy of Semaforo's data in /opt/semaforo/copies, and outside the server when a bucket is given.
# env:  NAME (semaforo)   KEEP (14)   HOME_DIR (/opt/semaforo)   BUCKET: an S3 bucket name, here or in /opt/semaforo/bucket (optional)
set -euo pipefail
NAME=${NAME:-semaforo}; KEEP=${KEEP:-14}; HOME_DIR=${HOME_DIR:-/opt/semaforo}
BUCKET=${BUCKET:-$(cat "$HOME_DIR/bucket" 2>/dev/null || true)}
SAID=$(docker exec "$NAME" node server/backup.ts /data/semaforo.db /copies "$KEEP")
FILE=$(basename "${SAID%% *}")
[ -s "$HOME_DIR/copies/$FILE" ] || { echo "$(date -Is) FAILED: $SAID"; exit 1; }
[ -z "$BUCKET" ] || aws s3 cp "$HOME_DIR/copies/$FILE" "s3://$BUCKET/semaforo/$FILE" --sse AES256 --only-show-errors
echo "$(date -Is) OK $FILE $(stat -c %s "$HOME_DIR/copies/$FILE") bytes${BUCKET:+, also in s3://$BUCKET/semaforo/}"
