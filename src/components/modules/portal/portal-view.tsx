"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { api } from "@/lib/api-session";
import type { PortalInvoice, PortalOrder, PortalStock } from "@/lib/api-client";
import { useAuth } from "@/store/auth";
import { formatCurrency } from "@/lib/format";
import { t } from "@/lib/i18n";

/** What a client of the warehouse sees: its own stock, orders and invoices, and a way to ask for goods to be sent. */
export function PortalView() {
  const router = useRouter();
  const { user, status, signOut } = useAuth();
  const [stock, setStock] = React.useState<PortalStock[]>([]);
  const [orders, setOrders] = React.useState<PortalOrder[]>([]);
  const [more, setMore] = React.useState<string | null>(null);
  const [invoices, setInvoices] = React.useState<PortalInvoice[]>([]);
  const [qty, setQty] = React.useState<Record<string, string>>({});
  const [ref, setRef] = React.useState("");
  const [error, setError] = React.useState("");
  const load = React.useCallback(async () => {
    try {
      const [s, o, i] = await Promise.all([api.portalStock(), api.portalOrders(), api.portalInvoices()]);
      setStock(s.stock); setOrders(o.orders); setMore(o.nextBefore); setInvoices(i.invoices);
    } catch (e) { setError((e as Error).message); }
  }, []);
  React.useEffect(() => {
    if (status === "anon") router.replace("/login");
    else if (status === "authed" && user && !user.portalCustomer) router.replace("/");
    else if (status === "authed") void load();
  }, [status, user, router, load]);
  if (status !== "authed" || !user?.portalCustomer) return <p className="p-6 text-sm text-muted-foreground">{t("Loading…")}</p>;

  const place = async (e: React.FormEvent) => {
    e.preventDefault(); setError("");
    const lines = stock.map((s) => ({ productId: s.productId, quantity: Math.floor(Number(qty[s.productId])) })).filter((l) => l.quantity > 0);
    if (!lines.length) { setError(t("Enter a quantity for at least one product.")); return; }
    try { const r = await api.portalPlaceOrder({ reference: ref.trim() || undefined, lines }); toast.success(t("Order {n} sent to the warehouse", { n: r.number })); setQty({}); setRef(""); await load(); }
    catch (err) { setError((err as Error).message); }
  };
  const older = async () => { if (!more) return; const r = await api.portalOrders(more); setOrders((o) => [...o, ...r.orders]); setMore(r.nextBefore); };

  return (
    <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6" data-testid="portal">
      <header className="flex items-center justify-between gap-3">
        <div><h1 className="text-lg font-semibold">{user.portalCustomer}</h1><p className="text-xs text-muted-foreground">{t("Your goods at the warehouse · signed in as {name}", { name: user.name })}</p></div>
        <Button variant="outline" size="sm" onClick={() => { signOut(); router.replace("/login"); }}>{t("Sign out")}</Button>
      </header>
      {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}

      <section aria-label={t("Your stock")} className="space-y-2">
        <h2 className="text-sm font-semibold">{t("Your stock")}</h2>
        {stock.length === 0 ? <EmptyState title={t("No products yet")} description={t("Your warehouse contact will assign your products.")} /> : (
          <form onSubmit={place} className="space-y-3">
            <MiniTable caption={t("Your stock")} head={["SKU", "Product", { label: "On hand", right: true }, { label: "Reserved", right: true }, { label: "Available", right: true }, "Lots", { label: "Send", right: true }]}>
              {stock.map((s) => (
                <tr key={s.productId}>
                  <td className="px-3 py-2 font-mono">{s.sku}</td><td className="px-3 py-2">{s.name}</td>
                  <td className="px-3 py-2 text-right tabular">{s.onHand}</td><td className="px-3 py-2 text-right tabular">{s.reserved}</td><td className="px-3 py-2 text-right tabular">{s.available}</td>
                  <td className="px-3 py-2 text-xs">{s.lots.map((l) => `${l.lot} ×${l.quantity}${l.onHold ? ` (${t("on hold")})` : ""}`).join(", ") || "—"}</td>
                  <td className="px-3 py-2 text-right"><Input inputMode="numeric" aria-label={t("Quantity to send for {sku}", { sku: s.sku })} value={qty[s.productId] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [s.productId]: e.target.value }))} className="ml-auto h-8 w-20 text-right" /></td>
                </tr>
              ))}
            </MiniTable>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs">{t("Your reference")}<Input value={ref} onChange={(e) => setRef(e.target.value)} className="mt-1 w-48" maxLength={40} /></label>
              <Button type="submit">{t("Ask the warehouse to send")}</Button>
            </div>
          </form>
        )}
      </section>

      <section aria-label={t("Your orders")} className="space-y-2">
        <h2 className="text-sm font-semibold">{t("Your orders")}</h2>
        {orders.length === 0 ? <p className="text-xs text-muted-foreground">{t("No orders yet.")}</p> : (
          <MiniTable caption={t("Your orders")} head={["Order", "Placed", "Status", "Items"]}>
            {orders.map((o) => (
              <tr key={o.id}><td className="px-3 py-2 font-mono">{o.number}</td><td className="px-3 py-2 tabular">{o.createdAt.slice(0, 10)}</td><td className="px-3 py-2"><Badge tone="neutral">{o.status}</Badge></td><td className="px-3 py-2 text-xs">{o.lines?.map((l) => `${l.sku} ×${l.quantity}`).join(", ")}</td></tr>
            ))}
          </MiniTable>
        )}
        {more && <Button variant="outline" size="sm" onClick={older}>{t("Older orders")}</Button>}
      </section>

      <section aria-label={t("Your invoices")} className="space-y-2">
        <h2 className="text-sm font-semibold">{t("Your invoices")}</h2>
        {invoices.length === 0 ? <p className="text-xs text-muted-foreground">{t("No invoices yet.")}</p> : (
          <MiniTable caption={t("Your invoices")} head={["Invoice", "Period", { label: "Total", right: true }, "Status"]}>
            {invoices.map((i) => (
              <tr key={i.number}><td className="px-3 py-2 font-mono">{i.number}</td><td className="px-3 py-2 tabular">{i.from} → {i.to}</td><td className="px-3 py-2 text-right tabular">{formatCurrency(i.total, true)}</td><td className="px-3 py-2"><Badge tone="neutral">{i.status}</Badge></td></tr>
            ))}
          </MiniTable>
        )}
      </section>
    </main>
  );
}
