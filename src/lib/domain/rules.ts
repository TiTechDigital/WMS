import type { WmsRules } from "@/types";

export const DEFAULT_RULES: WmsRules = {
  allocation: { strategy: "FEFO", allowPartial: true, minShelfLifeDays: 7, preferPickFace: true },
  replenishment: { triggerPct: 25, targetPct: 80, fromTypes: ["pallet", "bulk"] },
  wave: { groupBy: "carrier", maxOrders: 25, cutoffBufferMin: 90 },
  putaway: { preferConsolidation: true, minFreeUnits: 1 },
  alerts: { expiryDays: 30, lowStockPct: 100, cutoffRiskMin: 120 },
};

/** Returns a list of problems; an empty list means the rules are safe to save. */
export function validateRules(r: WmsRules): string[] {
  const errs: string[] = [];
  const int = (n: number) => Number.isInteger(n);
  if (!int(r.allocation.minShelfLifeDays) || r.allocation.minShelfLifeDays < 0 || r.allocation.minShelfLifeDays > 365) errs.push("Minimum shelf life must be 0–365 days.");
  if (r.replenishment.triggerPct < 1 || r.replenishment.triggerPct > 100) errs.push("Replenishment trigger must be 1–100%.");
  if (r.replenishment.targetPct <= r.replenishment.triggerPct || r.replenishment.targetPct > 100) errs.push("Replenishment target must be above the trigger and at most 100%.");
  if (r.replenishment.fromTypes.length === 0) errs.push("Choose at least one replenishment source.");
  if (!int(r.wave.maxOrders) || r.wave.maxOrders < 1 || r.wave.maxOrders > 500) errs.push("Wave size must be 1–500 orders.");
  if (!int(r.wave.cutoffBufferMin) || r.wave.cutoffBufferMin < 0 || r.wave.cutoffBufferMin > 1440) errs.push("Cut-off buffer must be 0–1440 minutes.");
  if (!int(r.putaway.minFreeUnits) || r.putaway.minFreeUnits < 1) errs.push("Putaway minimum free units must be at least 1.");
  if (!int(r.alerts.expiryDays) || r.alerts.expiryDays < 1 || r.alerts.expiryDays > 365) errs.push("Expiry alert window must be 1–365 days.");
  if (!int(r.alerts.cutoffRiskMin) || r.alerts.cutoffRiskMin < 0) errs.push("Cut-off risk window must be zero or more minutes.");
  return errs;
}
