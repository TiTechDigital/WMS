"use client";

import * as React from "react";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import { toInventory, toLocation, toProduct } from "@/lib/api-mappers";
import { useAuth } from "@/store/auth";
import { useWms } from "@/store/wms-store";
import type { LedgerEntry, WarehouseId } from "@/types";

/** In API mode, loads server state into the store after sign-in and whenever an action asks for a refresh. Renders nothing. */
export function ApiSync() {
  const { status } = useAuth();
  const { hydrate, warehouseId, setWarehouseId } = useWms();
  const wh = React.useRef(warehouseId);
  wh.current = warehouseId;

  const load = React.useCallback(async () => {
    const now = new Date().toISOString();
    const [{ sites }, { products: rawProducts }] = await Promise.all([api.sites(), api.products()]);
    const products = rawProducts.map((r) => toProduct(r, now));
    const byId = new Map(products.map((p) => [p.id, p]));
    apiSession.siteIds.clear();
    const inventory = [], locations = [], ledger: LedgerEntry[] = [];
    for (const s of sites) {
      apiSession.siteIds.set(s.code, s.id);
      const [inv, loc, led] = await Promise.all([api.inventory(s.id), api.siteLocations(s.id), api.ledger(s.id, 200)]);
      const wid = s.code as WarehouseId;
      const onHand = new Map<string, number>();
      for (const r of inv.inventory) onHand.set(String(r.locationId), (onHand.get(String(r.locationId)) ?? 0) + Number(r.total));
      inventory.push(...inv.inventory.map((r) => toInventory(r, wid, byId.get(String(r.productId)), now)));
      locations.push(...loc.locations.map((r) => toLocation(r, wid, onHand.get(String(r.id)) ?? 0, now)));
      const codeOf = new Map(inv.inventory.map((r) => [String(r.id), String(r.locationCode)]));
      ledger.push(...led.entries.map((e): LedgerEntry => ({ id: String(e.id), timestamp: new Date(String(e.createdAt)).toISOString(), warehouseId: wid, inventoryId: String(e.inventoryId), sku: String(e.sku), lot: String(e.lot ?? ""), locationCode: codeOf.get(String(e.inventoryId)) ?? "", delta: Number(e.delta), balance: Number(e.balance), reason: String(e.reason), ref: String(e.ref ?? ""), actor: "" })));
    }
    hydrate({ products, locations, inventory, ledger });
    if (sites.length && !sites.some((s) => s.code === wh.current)) setWarehouseId(sites[0].code as WarehouseId);
  }, [hydrate, setWarehouseId]);

  React.useEffect(() => {
    if (!API_MODE) return;
    apiSession.refresh = load;
    if (status === "authed") load().catch((e: Error) => toast.error("Could not load data from the server", { description: e.message }));
  }, [status, load]);

  return null;
}
