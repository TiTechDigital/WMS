import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: { absolute: "TiTech Authenticator" },
  description: "Your sign-in codes for TiTech Digital products, kept on your own device.",
  manifest: "/authenticatorapp.webmanifest",
  icons: { icon: "/authenticatorapp/icon.svg", apple: "/authenticatorapp/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "TiTech Auth", statusBarStyle: "black-translucent" },
  robots: { index: false },
};
export const viewport: Viewport = { themeColor: "#101923", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
