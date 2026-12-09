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
import { formatRelative } from "@/lib/format";
import { updateAvailable } from "@/lib/device";
import { readQueue } from "@/lib/offline-queue";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { useOnline } from "@/lib/offline-queue";
import { PwaRegister } from "@/components/layout/pwa";
import { QueueBadge } from "./queue-badge";
import { DeviceGate } from "./enroll";
import { LockGate } from "./lock";

export const HANDHELD_PAGES = ["/handheld", ...["receive", "putaway", "move", "pick", "count", "lookup", "transfer-in"].map((f) => `/handheld/${f}`)];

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
  const { user, offlineSession } = useAuth();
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
  // A newer build has been deployed: say so, and apply it by itself once the person is on the menu with nothing waiting to be sent.
  const [newer, setNewer] = React.useState(false);
  React.useEffect(() => {
    const mine = process.env.NEXT_PUBLIC_BUILD_ID;
    const check = async () => {
      try { const r = await fetch("/build", { cache: "no-store" }); const j = (await r.json()) as { id?: string }; setNewer(updateAvailable(mine, j.id)); } catch { /* offline: try later */ }
    };
    void check();
    const id = setInterval(check, 5 * 60_000);
    return () => clearInterval(id);
  }, []);
  React.useEffect(() => { if (newer && path === "/handheld" && readQueue().length === 0) location.reload(); }, [newer, path]);
  const [savedAt, setSavedAt] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!API_MODE) return;
    const id = setInterval(() => setSavedAt(apiSession.snapshotAt), 1000);
    return () => clearInterval(id);
  }, []);
  // Keep every handheld screen on the device, so it can be switched on and used with no connection at all.
  React.useEffect(() => {
    if (!ready || !online || !("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    void navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: "warm", urls: HANDHELD_PAGES })).catch(() => undefined);
  }, [ready, online]);
  const home = path === "/handheld";
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col bg-background text-foreground">
      <PwaRegister />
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
      {newer && <button type="button" data-testid="update-ready" onClick={() => location.reload()} className="bg-info-soft px-3 py-2 text-left text-sm font-semibold text-info-text">{t("A new version is ready. Tap to update.")}</button>}
      {offlineSession && <p role="status" data-testid="offline-session" className="bg-warning-soft px-3 py-1.5 text-xs font-semibold text-warning-text">{t("Working without a connection. Your sign-in is checked when the network returns; what you scan is kept and sent then.")}</p>}
      {savedAt && <p role="status" data-testid="saved-copy" className="bg-warning-soft px-3 py-1.5 text-xs text-warning-text">{t("Showing the copy saved on this device {when}. It updates when the connection returns.", { when: formatRelative(savedAt) })}</p>}
      <main className="flex-1 space-y-3 p-3"><LockGate><DeviceGate>{ready ? children : <p role="status" className="p-6 text-center text-muted-foreground">{t("Loading…")}</p>}</DeviceGate></LockGate></main>
    </div>
  );
}
