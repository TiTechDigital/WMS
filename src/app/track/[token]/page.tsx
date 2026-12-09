import type { Metadata } from "next";
import { PublicTrackingPage } from "@/components/modules/tracking/public-tracking";

export const metadata: Metadata = { title: "Track your parcel", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicTrackingPage token={decodeURIComponent(token)} />;
}
