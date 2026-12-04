import type { Metadata } from "next";
import { CycleCountsView } from "@/components/modules/cycle-counts/cycle-counts-view";

export const metadata: Metadata = { title: "Cycle Counts" };

export default function Page() {
  return <CycleCountsView />;
}
