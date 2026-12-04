import type { Metadata } from "next";
import { LpnsView } from "@/components/modules/lpns/lpns-view";

export const metadata: Metadata = { title: "Pallets & Stock Status" };

export default function Page() {
  return <LpnsView />;
}
