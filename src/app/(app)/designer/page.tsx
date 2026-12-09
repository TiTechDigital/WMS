import type { Metadata } from "next";
import { DesignerView } from "@/components/modules/designer/designer-view";

export const metadata: Metadata = { title: "Label & Document Designer" };

export default function Page() {
  return <DesignerView />;
}
