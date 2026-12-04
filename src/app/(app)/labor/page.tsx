import type { Metadata } from "next";
import { LaborView } from "@/components/modules/labor/labor-view";

export const metadata: Metadata = { title: "Labor Management" };

export default function Page() {
  return <LaborView />;
}
