import { AuthGate } from "@/components/layout/auth-gate";
import { HandheldShell } from "@/components/handheld/shell";

export const metadata = { title: "Stokka handheld", manifest: "/handheld.webmanifest" };

export default function HandheldLayout({ children }: { children: React.ReactNode }) {
  return <AuthGate><HandheldShell>{children}</HandheldShell></AuthGate>;
}
