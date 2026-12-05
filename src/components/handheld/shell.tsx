"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { hotkeyTarget } from "@/lib/handheld-keys";
import { ArrowLeft, Maximize2, Minimize2, Volume2, VolumeX, Wifi, WifiOff } from "lucide-react";
import { feedback, feedbackPrefs, setFeedbackPrefs } from "@/lib/feedback";
import { useWms } from "@/store/wms-store";
import { API_MODE } from "@/lib/api-mode";
import { apiSession } from "@/lib/api-session";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { useOnline } from "@/lib/offline-queue";
import { QueueBadge } from "./queue-badge";
import { DeviceGate } from "./enroll";

/** Frame for the handheld screens: no sidebar, big targets, a status strip, and an optional kiosk mode (fullscreen, screen kept awake). */
export function HandheldShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { const to = hotkeyTarget(e.key, path); if (to) { e.preventDefault(); router.push(to); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [path, router]);
  const { warehouseId } = useWms();
  const { user } = useAuth();
  const online = useOnline();
  const [sound, setSound] = React.useState(true);
  const [kiosk, setKiosk] = React.useState(false);
  const wake = React.useRef<{ release: () => Promise<void> } | null>(null);
  React.useEffect(() => { setSound(feedbackPrefs().sound); }, []);
  React.useEffect(() => {
    const onFs = () => { if (!document.fullscreenElement) { setKiosk(false); void wake.current?.release(); wake.current = null; } };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  // The browser drops the screen lock whenever the page is hidden; take it again when the person comes back.
  React.useEffect(() => {
    const again = async () => {
      if (document.visibilityState !== "visible" || !document.fullscreenElement) return;
      try { wake.current = (await (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen")) ?? null; } catch { /* refused */ }
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, []);
  const toggleKiosk = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
        wake.current = (await (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen")) ?? null;
        setKiosk(true);
      } else await document.exitFullscreen();
    } catch { /* the browser refused: stay in normal mode */ }
  };
  // With a server, scans must wait for the first load; otherwise they would be checked against placeholder data.
  const [ready, setReady] = React.useState(!API_MODE);
  React.useEffect(() => {
    if (ready) return;
    let frame = 0;
    // After the store has taken the data, wait one frame so the screens below render with it, not with placeholders.
    const id = setInterval(() => { if (apiSession.hydrated && !frame) frame = requestAnimationFrame(() => setReady(true)); }, 100);
    return () => { clearInterval(id); cancelAnimationFrame(frame); };
  }, [ready]);
  const home = path === "/handheld";
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col bg-background text-foreground">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-card px-2 py-2">
        {home ? <span className="px-2 text-base font-extrabold">Stokka</span> : (
          <Link href="/handheld" className="grid size-12 place-items-center rounded-lg border-2" aria-label={t("Back to menu")}><ArrowLeft /></Link>
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold">{warehouseId}</p>
          <p className="truncate text-xs text-muted-foreground">{user?.name}</p>
        </div>
        <QueueBadge />
        <span className={online ? "text-success-text" : "text-danger-text"} role="status" aria-label={online ? t("Online") : t("Offline")}>{online ? <Wifi className="size-5" /> : <WifiOff className="size-5" />}</span>
        <button type="button" className="grid size-10 place-items-center rounded-lg border" aria-pressed={sound} aria-label={sound ? t("Sound on") : t("Sound off")}
          onClick={() => { const n = !sound; setSound(n); setFeedbackPrefs({ sound: n }); if (n) feedback("good"); }}>{sound ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}</button>
        <button type="button" className="grid size-10 place-items-center rounded-lg border" aria-pressed={kiosk} aria-label={kiosk ? t("Leave kiosk mode") : t("Kiosk mode")} onClick={toggleKiosk}>{kiosk ? <Minimize2 className="size-5" /> : <Maximize2 className="size-5" />}</button>
        <LanguageSwitcher />
      </header>
      <main className="flex-1 space-y-3 p-3"><DeviceGate>{ready ? children : <p role="status" className="p-6 text-center text-muted-foreground">{t("Loading…")}</p>}</DeviceGate></main>
    </div>
  );
}
