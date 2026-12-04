import type { Metadata } from "next";
import { QualityView } from "@/components/modules/quality/quality-view";

export const metadata: Metadata = { title: "Quality" };

export default function Page() {
  return <QualityView />;
}
