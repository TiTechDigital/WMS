"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeftRight, Barcode, Pencil, SlidersHorizontal } from "lucide-react";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProductThumb } from "@/components/shared/product-thumb";
import { StatusBadge } from "@/components/shared/status-badge";
import { DescriptionList, SectionTitle } from "@/components/shared/description-list";
import { ActivityFeed } from "@/components/shared/activity-feed";
import { EmptyState } from "@/components/shared/empty-state";
import { useWms } from "@/store/wms-store";
import { STOCK_STATUS, PRODUCT_STATUS } from "@/lib/status";
import { useAuth } from "@/store/auth";
import { formatCurrency, formatDate, formatNumber, formatRelative } from "@/lib/format";
import { WAREHOUSES } from "@/lib/constants";
import { t as tr, tx } from "@/lib/i18n";

export function InventoryDrawer({ productId, onOpenChange }: { productId: string | null; onOpenChange: (open: boolean) => void }) {
  const canMoney = useAuth().can("money.view");
  const { products, suppliers, inventory, all, activity, warehouse, orders, inbound } = useWms();
  const product = products.find((p) => p.id === productId);
  const rows = inventory.filter((r) => r.productId === productId);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const available = rows.reduce((s, r) => s + r.available, 0);
  const reserved = rows.reduce((s, r) => s + r.reserved, 0);
  const scale = warehouse.id === "WH-ATL" ? 1 : warehouse.id === "WH-DAL" ? 0.55 : 0.42;
  const min = product ? Math.round(product.minStock * scale) : 0;
  const max = product ? Math.round(product.maxStock * scale) : 0;
  const supplier = suppliers.find((s) => s.id === product?.supplierId);
  const events = activity.filter((a) => product && (a.entity === product.sku || a.details.includes(product.sku))).slice(0, 10);
  const openOrders = orders.filter((o) => !["shipped", "delivered", "cancelled"].includes(o.status) && o.lines.some((l) => l.productId === productId));
  const incoming = inbound.filter((s) => s.status !== "completed" && s.lines.some((l) => l.productId === productId));

  return (
    <Sheet open={!!productId} onOpenChange={onOpenChange}>
      <SheetContent width="lg">
        {product && (
          <>
            <SheetHeader>
              <div className="flex gap-3">
                <ProductThumb category={product.category} imageUrl={product.imageUrl} size="lg" />
                <div className="min-w-0">
                  <SheetTitle className="truncate">{product.name}</SheetTitle>
                  <SheetDescription className="mt-0.5 flex items-center gap-2 font-mono">
                    {product.sku}
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <Barcode className="size-3" /> {product.barcode}
                    </span>
                  </SheetDescription>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {rows[0] && <StatusBadge map={STOCK_STATUS} value={rows[0].status} />}
                    <StatusBadge map={PRODUCT_STATUS} value={product.status} dot={false} />
                    <Badge>{tx(product.category)}</Badge>
                    {product.storage !== "ambient" && <Badge tone={product.storage === "chilled" ? "cyan" : product.storage === "hazmat" ? "danger" : "violet"}>{product.storage}</Badge>}
                  </div>
                </div>
              </div>
            </SheetHeader>
            <SheetBody className="space-y-5">
              <div className="grid grid-cols-4 gap-2">
                {[
                  ["On hand", total],
                  ["Available", available],
                  ["Reserved", reserved],
                  ["Inbound", incoming.reduce((s, x) => s + x.lines.filter((l) => l.productId === productId).reduce((a, l) => a + l.expected - l.received, 0), 0)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-md border bg-subtle px-3 py-2">
                    <div className="text-2xs text-muted-foreground">{k}</div>
                    <div className="text-base font-semibold tabular">{formatNumber(v as number)}</div>
                  </div>
                ))}
              </div>
              <div>
                <div className="mb-1.5 flex justify-between text-2xs text-muted-foreground tabular">
                  <span>{tr("Min")} {formatNumber(min)}</span>
                  <span>{max ? Math.round((total / max) * 100) : 0}{tr("% of max")}</span>
                  <span>{tr("Max")} {formatNumber(max)}</span>
                </div>
                <div className="relative">
                  <Progress value={max ? (total / max) * 100 : 0} size="md" tone={total < min ? (total === 0 ? "danger" : "warning") : total > max ? "neutral" : "success"} />
                  <span className="absolute top-[-3px] h-4 w-px bg-foreground/50" style={{ left: `${(min / max) * 100}%` }} title={tr("Minimum")} />
                </div>
              </div>

              <Tabs defaultValue="locations">
                <TabsList>
                  <TabsTrigger value="locations">{tr("Locations (")}{rows.length})</TabsTrigger>
                  <TabsTrigger value="network">{tr("Network")}</TabsTrigger>
                  <TabsTrigger value="details">{tr("Details")}</TabsTrigger>
                  <TabsTrigger value="history">{tr("History")}</TabsTrigger>
                </TabsList>
                <TabsContent value="locations" className="pt-4">
                  <div className="overflow-hidden rounded-md border">
                    <table className="w-full text-[13px]">
                      <thead className="bg-subtle text-xs text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-3 py-2 text-left font-medium">{tr("Location")}</th>
                          <th scope="col" className="px-3 py-2 text-left font-medium">{tr("Lot")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Avail.")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Res.")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{tr("Total")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id} className="border-t">
                            <td className="px-3 py-2">
                              <Link href={`/locations?q=${r.locationCode}`} className="font-mono text-xs text-primary hover:underline">
                                {r.locationCode}
                              </Link>
                            </td>
                            <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                              {r.lot}
                              {r.expiresAt && <div className="text-2xs">{tr("exp")} {formatDate(r.expiresAt)}</div>}
                            </td>
                            <td className="px-3 py-2 text-right tabular">{formatNumber(r.available)}</td>
                            <td className="px-3 py-2 text-right tabular text-muted-foreground">{formatNumber(r.reserved)}</td>
                            <td className="px-3 py-2 text-right font-medium tabular">{formatNumber(r.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {rows.length === 0 && <EmptyState title={tr("Not stocked at this site")} />}
                  </div>
                  {(openOrders.length > 0 || incoming.length > 0) && (
                    <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                      <div className="rounded-md border p-3">
                        <SectionTitle>{tr("Open demand")}</SectionTitle>
                        {openOrders.slice(0, 4).map((o) => (
                          <Link key={o.id} href={`/orders?id=${o.id}`} className="flex justify-between py-0.5 hover:text-primary">
                            <span className="font-mono">{o.id}</span>
                            <span className="tabular">{o.lines.find((l) => l.productId === productId)?.quantity} {tr("units")}</span>
                          </Link>
                        ))}
                        {openOrders.length === 0 && <span className="text-muted-foreground">{tr("None")}</span>}
                      </div>
                      <div className="rounded-md border p-3">
                        <SectionTitle>{tr("Incoming supply")}</SectionTitle>
                        {incoming.slice(0, 4).map((s) => (
                          <Link key={s.id} href={`/inbound?id=${s.id}`} className="flex justify-between py-0.5 hover:text-primary">
                            <span className="font-mono">{s.id}</span>
                            <span className="tabular">{s.lines.find((l) => l.productId === productId)?.expected} {tr("units")}</span>
                          </Link>
                        ))}
                        {incoming.length === 0 && <span className="text-muted-foreground">{tr("None")}</span>}
                      </div>
                    </div>
                  )}
                </TabsContent>
                <TabsContent value="network" className="space-y-2 pt-4">
                  {WAREHOUSES.map((w) => {
                    const t = all.inventory.filter((r) => r.warehouseId === w.id && r.productId === productId).reduce((s, r) => s + r.total, 0);
                    const net = all.inventory.filter((r) => r.productId === productId).reduce((s, r) => s + r.total, 0) || 1;
                    return (
                      <div key={w.id} className="rounded-md border p-3">
                        <div className="mb-1.5 flex items-center justify-between text-[13px]">
                          <span className="font-medium">
                            {w.name} {w.id === warehouse.id && <Badge tone="primary">{tr("Current")}</Badge>}
                          </span>
                          <span className="tabular">{formatNumber(t)} {tr("units")}</span>
                        </div>
                        <Progress value={(t / net) * 100} size="xs" />
                      </div>
                    );
                  })}
                </TabsContent>
                <TabsContent value="details" className="pt-4">
                  <p className="mb-4 text-[13px] text-muted-foreground">{tx(product.description)}</p>
                  <DescriptionList
                    items={[
                      ["Brand", product.brand],
                      ["Unit of measure", `${product.uom}${product.unitsPerCase > 1 ? ` · ${product.unitsPerCase}/case` : ""}`],
                      ["Weight", `${product.weightKg} kg`],
                      ["Dimensions", `${product.dimensions.length} × ${product.dimensions.width} × ${product.dimensions.height} cm`],
                      ...(canMoney ? ([["Unit cost", formatCurrency(product.unitCost, true)], ["Stock value", formatCurrency(total * product.unitCost)]] as [React.ReactNode, React.ReactNode][]) : []),
                      ["Supplier", supplier ? <Link href="/suppliers" className="text-primary hover:underline">{supplier.name}</Link> : "—"],
                      ["Lead time", supplier ? `${supplier.leadTimeDays} days` : "—"],
                      ["Reorder qty", formatNumber(product.reorderQty)],
                      ["Last updated", rows[0] ? formatRelative(rows[0].updatedAt) : "—"],
                    ]}
                  />
                </TabsContent>
                <TabsContent value="history" className="pt-4">
                  {events.length ? <ActivityFeed events={events} /> : <EmptyState title={tr("No recent transactions")} description={tr("Movements for this SKU at this site will appear here.")} />}
                </TabsContent>
              </Tabs>
            </SheetBody>
            <SheetFooter className="justify-between">
              <Button variant="ghost" asChild>
                <Link href={`/products?edit=${product.id}`}>
                  <Pencil /> {tr("Edit product")}
                </Link>
              </Button>
              <div className="flex gap-2">
                <Button variant="secondary" asChild>
                  <Link href={`/adjustments?new=1&sku=${encodeURIComponent(product.sku)}`}>
                    <SlidersHorizontal /> {tr("Adjust")}
                  </Link>
                </Button>
                <Button asChild>
                  <Link href={`/transfers?new=1&sku=${encodeURIComponent(product.sku)}`}>
                    <ArrowLeftRight /> {tr("Transfer")}
                  </Link>
                </Button>
              </div>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
