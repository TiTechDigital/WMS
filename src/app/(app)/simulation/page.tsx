import type { Metadata } from "next";
import { SimulationView } from "@/components/modules/simulation/simulation-view";

export const metadata: Metadata = { title: "What-if Simulation" };

export default function Page() {
  return <SimulationView />;
}
