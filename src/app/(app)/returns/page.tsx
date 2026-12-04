import type { Metadata } from "next";
import { ReturnsView } from "@/components/modules/returns/returns-view";

export const metadata: Metadata = { title: "Returns" };

export default function Page() {
  return <ReturnsView />;
}
