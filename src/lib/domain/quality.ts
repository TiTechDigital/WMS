/** Sampling plan: sample size and accept number by lot size (a simplified single-sampling table). */
const TABLE: [maxLot: number, sample: number, accept: number][] = [
  [15, 3, 0], [50, 5, 0], [150, 8, 1], [500, 13, 1], [1200, 20, 2], [Infinity, 32, 3],
];

export function samplingPlan(lotSize: number): { sampleSize: number; acceptNumber: number } {
  if (!(lotSize > 0)) return { sampleSize: 0, acceptNumber: 0 };
  const [, n, c] = TABLE.find(([m]) => lotSize <= m)!;
  return { sampleSize: Math.min(n, lotSize), acceptNumber: c };
}

export type Disposition = "release" | "quarantine" | "reject";

/** A critical defect fails the lot regardless of count; otherwise the lot passes when defects <= accept number. */
export function judge(sampleSize: number, acceptNumber: number, defects: number, critical: boolean): { passed: boolean; disposition: Disposition } {
  if (defects < 0 || defects > sampleSize || !Number.isInteger(defects)) throw new RangeError("defects must be a whole number within the sample");
  if (critical) return { passed: false, disposition: "reject" };
  if (defects <= acceptNumber) return { passed: true, disposition: "release" };
  return { passed: false, disposition: defects > sampleSize / 2 ? "reject" : "quarantine" };
}

export const holdFor = (d: Disposition, kind: "qc" | "damage") => (d === "release" ? "available" : kind === "damage" || d === "reject" ? "damaged" : "qc_hold") as "available" | "damaged" | "qc_hold";
