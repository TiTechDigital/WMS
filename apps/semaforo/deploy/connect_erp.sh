#!/usr/bin/env bash
# Tells the ERP where Semaforo is and gives it the key, without the key ever being shown.
# Usage: sudo ./deploy/connect_erp.sh https://erp.example.com/semaforo "Company Name"
set -euo pipefail
ADDRESS=${1:?Usage: $0 <Semaforo address> <company>}; COMPANY=${2:?Usage: $0 <Semaforo address> <company>}
SITE=${SITE:-titecherp.localhost}; CONTAINER=${CONTAINER:-titecherp-backend-1}; HOME_DIR=${HOME_DIR:-/opt/semaforo}
docker exec -i -w /home/frappe/frappe-bench/sites "$CONTAINER" ../env/bin/python -W ignore -c '
import sys
import frappe
site, address, company = sys.argv[1:4]
frappe.init(site=site, sites_path=".")
frappe.connect()
if not frappe.db.exists("Company", company):
    sys.exit("No such company: " + company + ". Companies: " + ", ".join(frappe.get_all("Company", pluck="name")))
s = frappe.get_single("Semaforo Settings")
s.update({"enabled": 1, "company": company, "service_url": address, "service_key": sys.stdin.read().strip(), "monday_message": 1})
s.save()
frappe.db.commit()
from erpnext.erpnext_integrations import semaforo
print("Semaforo answers:", semaforo._post("/status", {}))
' "$SITE" "$ADDRESS" "$COMPANY" < "$HOME_DIR/key"
echo "OK. In the ERP: Semaforo Settings, Send Everything Now."
