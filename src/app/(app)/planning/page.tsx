import type { Metadata } from "next";
import { PlanningView } from "@/components/modules/planning/planning-view";

export const metadata: Metadata = { title: "Planning" };

export default function Page() {
  return <PlanningView />;
}
