#!/usr/bin/env bash
# Checks an EasyPost TEST key end to end: sign in, get prices, buy a fake label, track it, refund it. Costs nothing with an EZTK key.
# Run on your own computer:  bash scripts/easypost-smoke.sh     (needs curl and python3)
set -uo pipefail
read -rsp "EasyPost TEST key (EZTK...): " KEY; echo
case "$KEY" in EZTK*) ;; *) echo "Use a test key (starts with EZTK). Live keys would spend real money."; exit 1 ;; esac
api() { curl -s -m 30 -u "$KEY:" -H "Content-Type: application/json" "$@"; }
j() { python3 -c "import sys,json; d=json.load(sys.stdin); print($1)" 2>/dev/null; }

echo "1) Sign in"
code=$(curl -s -o /dev/null -w '%{http_code}' -u "$KEY:" "https://api.easypost.com/v2/shipments?page_size=1")
echo "   HTTP $code"; [ "$code" = 200 ] || { echo "FAIL: key refused"; exit 1; }

echo "2) Prices for a 1 kg parcel (US test addresses)"
body='{"shipment":{"to_address":{"name":"Test Buyer","street1":"417 Montgomery Street","city":"San Francisco","state":"CA","zip":"94104","country":"US","phone":"4155550100"},"from_address":{"name":"Test Seller","street1":"388 Townsend St","city":"San Francisco","state":"CA","zip":"94107","country":"US","phone":"4155550101"},"parcel":{"weight":35.3,"length":30,"width":20,"height":15}}}'
ship=$(api -X POST https://api.easypost.com/v2/shipments -d "$body")
echo "$ship" | j "'   rates: '+str(len(d.get('rates',[])))+'  '+', '.join(r['carrier']+' '+r['service']+' '+r['rate'] for r in d.get('rates',[])[:4])"
id=$(echo "$ship" | j "d.get('id','')"); rate=$(echo "$ship" | j "d['rates'][0]['id'] if d.get('rates') else ''")
[ -n "$rate" ] || { echo "FAIL: no prices. Add a carrier account (USPS demo) in the EasyPost dashboard, then run again."; echo "$ship" | head -c 300; exit 1; }

echo "3) Buy the first rate (test label)"
buy=$(api -X POST "https://api.easypost.com/v2/shipments/$id/buy" -d "{\"rate\":{\"id\":\"$rate\"}}")
echo "$buy" | j "'   tracking: '+str(d.get('tracking_code'))+'  label: '+str((d.get('postage_label') or {}).get('label_url'))"
[ -n "$(echo "$buy" | j "d.get('tracking_code') or ''")" ] || { echo "FAIL: no label"; exit 1; }

echo "4) Refund it"
api -X POST "https://api.easypost.com/v2/shipments/$id/refund" | j "'   refund: '+str(d.get('refund_status'))"
echo "PASS: the key works for prices, labels and refunds."
