import type { Order, OrderStatus, ReturnDisposition, ReturnLine, ReturnOrder } from "@/types";

const RETURNABLE: OrderStatus[] = ["shipped", "delivered"];
export const RETURN_WINDOW_DAYS = 30;

export const isReturnable = (o: Order, now: Date) => {
  if (!RETURNABLE.includes(o.status) || !o.shippedAt) return false;
  return (now.getTime() - new Date(o.shippedAt).getTime()) / 86400000 <= RETURN_WINDOW_DAYS;
};

/** Quantity of each SKU on `order` that has not already been claimed by an open or closed return. */
export function returnableQty(order: Order, existing: ReturnOrder[]) {
  const claimed = new Map<string, number>();
  existing
    .filter((r) => r.orderId === order.id && r.status !== "rejected")
    .forEach((r) => r.lines.forEach((l) => claimed.set(l.productId, (claimed.get(l.productId) ?? 0) + l.quantity)));
  return order.lines.map((l) => ({ line: l, available: Math.max(0, l.packed || l.quantity) - (claimed.get(l.productId) ?? 0) })).filter((x) => x.available > 0);
}

export const refundValue = (lines: ReturnLine[], onlyRestockable = false) =>
  Number(lines.filter((l) => !onlyRestockable || l.disposition === "restock").reduce((s, l) => s + l.receivedQty * l.unitPrice, 0).toFixed(2));

export const isReceiptComplete = (lines: ReturnLine[]) => lines.length > 0 && lines.every((l) => l.disposition !== undefined && l.receivedQty >= 0 && l.receivedQty <= l.quantity);

/** Stock movements a received return produces. Only "restock" lines return to sellable inventory. */
export function stockMovements(lines: ReturnLine[]): { productId: string; quantity: number; disposition: ReturnDisposition }[] {
  return lines.filter((l) => l.receivedQty > 0 && l.disposition === "restock").map((l) => ({ productId: l.productId, quantity: l.receivedQty, disposition: "restock" as const }));
}
