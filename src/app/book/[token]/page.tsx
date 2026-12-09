import type { Metadata } from "next";
import { PublicBooking } from "@/components/modules/dock/public-booking";

export const metadata: Metadata = { title: "Book a dock slot", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicBooking token={decodeURIComponent(token)} />;
}
