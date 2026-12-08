import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: { absolute: "TiTechAuth - Authenticator app" },
  description: "TiTechAuth is a free authenticator app from TiTech Digital: two-step verification (2FA, TOTP) codes for Stokka and any other service, made on your own device.",
  keywords: ["authenticator", "authenticator app", "2FA", "two-step verification", "TOTP", "one-time codes", "TiTechAuth", "TiTech Digital"],
  manifest: "/authenticatorapp.webmanifest",
  icons: { icon: "/authenticatorapp/icon.svg", apple: "/authenticatorapp/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "TiTechAuth", statusBarStyle: "black-translucent" },
  robots: { index: true, follow: true },
};
export const viewport: Viewport = { themeColor: "#101923", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function Layout({ children }: { children: React.ReactNode }) {
  // The app-wide page background is light; without this it shows through under the phone's status bar and when the page is pulled.
  return (
    <>
      <style>{"html,body{background:#101923!important;color-scheme:dark}"}</style>
      {children}
    </>
  );
}
