import type { Metadata } from "next";
import { SerialsView } from "@/components/modules/serials/serials-view";

export const metadata: Metadata = { title: "Serial Numbers" };

export default function Page() {
  return <SerialsView />;
}
