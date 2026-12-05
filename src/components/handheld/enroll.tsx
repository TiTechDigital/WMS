"use client";

import * as React from "react";
import { Lock } from "lucide-react";
import { api, API_MODE } from "@/lib/api-session";
import { deviceIdentity, forgetDevice, saveDevice, type DeviceIdentity } from "@/lib/device";
import { BigButton } from "./kit";
import { applyDeviceConfig, collectHealth } from "@/lib/device";
import { setScannerConfig } from "@/lib/scanner-config";
import { setPrintConfig, type PrintConfig } from "@/lib/print";
import { setFeedbackPrefs } from "@/lib/feedback";
import { clearSnapshot } from "@/lib/offline-cache";
import { discard, readQueue } from "@/lib/offline-queue";
import type { DeviceCommand } from "@/lib/api-client";
import { t } from "@/lib/i18n";

/** Carries out what an Admin asked for. The server is told first, so a command that restarts the page is not repeated. */
async function runCommand(id: string, token: string, command: DeviceCommand, health: Awaited<ReturnType<typeof collectHealth>>) {
  await api.deviceHeartbeat(id, token, health, command).catch(() => undefined);
  if (command === "reload") { location.reload(); return; }
  await api.logout().catch(() => undefined);
  await clearSnapshot();
  if (command === "wipe") { readQueue().forEach((c) => discard(c.id)); forgetDevice(); }
  location.href = "/login";
}

/**
 * Handheld enrolment. An Admin registers the device and gets a one-time code; typing it here binds this browser to that device.
 * An enrolled device checks in every minute, and if an Admin switches it off or re-issues its code, this screen locks.
 */
export function DeviceGate({ children }: { children: React.ReactNode }) {
  const [id, setId] = React.useState<DeviceIdentity | null>(null);
  const [locked, setLocked] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [required, setRequired] = React.useState(false);

  React.useEffect(() => {
    if (!API_MODE) return;
    api.devicePolicy().then((p) => setRequired(p.requireEnrolledHandhelds)).catch(() => undefined);
    // The server refused a request because this device was switched off: lock at once, without waiting for the next check-in.
    const onLocked = () => setLocked(t("This device has been switched off by an Admin."));
    window.addEventListener("wms:device-locked", onLocked);
    const d = deviceIdentity();
    setId(d);
    if (!d) return () => window.removeEventListener("wms:device-locked", onLocked);
    const beat = async () => {
      try {
        const health = await collectHealth();
        const r = await api.deviceHeartbeat(d.id, d.token, health);
        if (r.active) {
          applyDeviceConfig(r.config, { scanner: (c) => setScannerConfig(c), print: (c) => setPrintConfig(c as Partial<PrintConfig>), feedback: (c) => setFeedbackPrefs(c) });
          if (r.command) await runCommand(d.id, d.token, r.command, health);
        }
        setLocked(r.active ? null : r.reason === "disabled" ? t("This device has been switched off by an Admin.") : t("This device is no longer enrolled. Ask an Admin for a new code."));
      } catch { /* offline: keep working */ }
    };
    void beat();
    const timer = setInterval(beat, 60_000);
    return () => { clearInterval(timer); window.removeEventListener("wms:device-locked", onLocked); };
  }, []);

  if (locked) {
    return (
      <div role="alert" className="space-y-4 rounded-xl border-2 border-danger p-4" data-testid="device-locked">
        <Lock className="size-10 text-danger-text" aria-hidden />
        <p className="text-lg font-bold">{locked}</p>
        <BigButton tone="secondary" onClick={() => { forgetDevice(); setId(null); setLocked(null); }}>{t("Forget this device")}</BigButton>
      </div>
    );
  }
  return (
    <>
      {API_MODE && !id && !asking && !required && (
        <button type="button" onClick={() => setAsking(true)} className="mb-3 w-full rounded-lg border-2 border-dashed px-3 py-2 text-left text-sm text-muted-foreground" data-testid="enroll-prompt">
          {t("This device is not enrolled. Tap to enrol it with a code from your Admin.")}
        </button>
      )}
      {API_MODE && !id && (asking || required) && (
        <form className="mb-3 space-y-2 rounded-xl border-2 p-3" onSubmit={async (e) => {
          e.preventDefault(); setErr(null);
          try { const r = await api.enrollDevice(code.trim()); const d = { id: r.deviceId, name: r.name, token: r.token }; saveDevice(d); setId(d); setAsking(false); setCode(""); }
          catch (x) { setErr((x as Error).message); }
        }}>
          <label htmlFor="enroll-code" className="font-bold">{t("Enrolment code")}</label>
          <input id="enroll-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} autoCapitalize="characters" autoComplete="off" className="h-14 w-full rounded-lg border-2 px-3 font-mono text-2xl tracking-widest" />
          {err && <p role="alert" className="text-danger-text">{err}</p>}
          <div className="grid grid-cols-2 gap-2"><BigButton type="submit" disabled={code.length !== 8}>{t("Enrol")}</BigButton>{!required && <BigButton tone="secondary" onClick={() => setAsking(false)}>{t("Not now")}</BigButton>}</div>
        </form>
      )}
      {required && !id && <p role="status" className="mb-3 text-sm text-muted-foreground">{t("Your company only allows changes from enrolled handhelds. Enter the code from your Admin.")}</p>}
      {id && <p className="mb-2 text-xs text-muted-foreground" data-testid="device-name">{t("Device")}: {id.name}</p>}
      {required && !id ? null : children}
    </>
  );
}
