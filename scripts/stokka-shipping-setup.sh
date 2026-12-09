#!/usr/bin/env bash
# Turns on Stokka Shipping: checks your EasyPost key, then saves it on the Render API service and redeploys.
# Run on your own computer:  RENDER_API_KEY=rnd_xxx RENDER_SERVICE_ID=srv-xxx bash scripts/stokka-shipping-setup.sh
# RENDER_API_KEY: Render account settings, API keys. RENDER_SERVICE_ID: the srv- id in the API service URL.


set -euo pipefail
: "${RENDER_API_KEY:?Set RENDER_API_KEY first}"
: "${RENDER_SERVICE_ID:?Set RENDER_SERVICE_ID first}"

read -rsp "EasyPost API key (EZTK... for test, EZAK... for live): " KEY; echo
case "$KEY" in EZTK*|EZAK*) ;; *) false ;; esac || { echo "That does not look like an EasyPost key."; exit 1; }

code=$(curl -s -o /dev/null -w '%{http_code}' -u "$KEY:" "https://api.easypost.com/v2/shipments?page_size=1")
[ "$code" = "200" ] || { echo "EasyPost refused the key - HTTP $code. Nothing was saved."; exit 1; }
echo "EasyPost accepted the key - ${KEY:0:4} key."

read -rp "Save it on Render as STOKKA_EASYPOST_KEY and redeploy? [y/N] " yn
[[ "$yn" =~ ^[Yy]$ ]] || { echo "Stopped. Nothing was saved."; exit 0; }

payload=$(printf '{"value":"%s"}' "$KEY")
curl -sf -X PUT "https://api.render.com/v1/services/$RENDER_SERVICE_ID/env-vars/STOKKA_EASYPOST_KEY" \
  -H "Authorization: Bearer $RENDER_API_KEY" -H "Content-Type: application/json" -d "$payload" >/dev/null && echo "Saved on Render."
curl -sf -X POST "https://api.render.com/v1/services/$RENDER_SERVICE_ID/deploys" \
  -H "Authorization: Bearer $RENDER_API_KEY" -H "Content-Type: application/json" -d '{}' >/dev/null && echo "Redeploy started."
echo "Next: in Stokka, Settings -> Carriers -> Add carrier -> Stokka Shipping -> Test connection."
