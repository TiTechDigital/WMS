import type { Metadata } from "next";
import { TraceabilityView } from "@/components/modules/traceability/traceability-view";

export const metadata: Metadata = { title: "Lot Traceability" };

export default function Page() {
  return <TraceabilityView />;
}
