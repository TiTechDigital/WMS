import type { Metadata } from "next";
import { InsightsView } from "@/components/modules/insights/insights-view";

export const metadata: Metadata = { title: "Insights & Alerts" };

export default function Page() {
  return <InsightsView />;
}
