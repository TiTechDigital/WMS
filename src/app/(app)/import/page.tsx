import type { Metadata } from "next";
import { ImportView } from "@/components/modules/import/import-view";

export const metadata: Metadata = { title: "Bulk Import" };

export default function Page() {
  return <ImportView />;
}
