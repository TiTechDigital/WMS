import type { Metadata } from "next";
import { RulesView } from "@/components/modules/rules/rules-view";

export const metadata: Metadata = { title: "Warehouse Rules" };

export default function Page() {
  return <RulesView />;
}
