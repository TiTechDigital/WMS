import type { InventoryRecord } from "@/types";

const DAY = 86400000;
export const daysToExpiry = (r: Pick<InventoryRecord, "expiresAt">, now: Date) => (r.expiresAt ? Math.floor((new Date(r.expiresAt).getTime() - now.getTime()) / DAY) : null);
export const isExpired = (r: Pick<InventoryRecord, "expiresAt">, now: Date) => {
  const d = daysToExpiry(r, now);
  return d !== null && d < 0;
};
export const isExpiring = (r: Pick<InventoryRecord, "expiresAt">, now: Date, withinDays: number) => {
  const d = daysToExpiry(r, now);
  return d !== null && d >= 0 && d <= withinDays;
};
/** Stock that can be allocated: no hold, and not expired or about to. */
export const isSellable = (r: InventoryRecord, now: Date, minShelfLifeDays = 0) => {
  if (r.hold && r.hold !== "available") return false;
  const d = daysToExpiry(r, now);
  return d === null || d >= minShelfLifeDays;
};
