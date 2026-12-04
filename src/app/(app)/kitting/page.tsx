import type { Metadata } from "next";
import { KittingView } from "@/components/modules/kitting/kitting-view";

export const metadata: Metadata = { title: "Kitting" };

export default function Page() {
  return <KittingView />;
}
