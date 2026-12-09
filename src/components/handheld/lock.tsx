"use client";

import * as React from "react";
import { Lock } from "lucide-react";
import { API_MODE } from "@/lib/api-mode";
import { useAuth } from "@/store/auth";
import { checkPin, hasPin, isOpen, lockMinutes, setOpen, setPin, weakPin, MAX_TRIES } from "@/lib/device-lock";
import { BigButton } from "./kit";
import { t } from "@/lib/i18n";

/**
 * Closes the handheld behind the person's PIN when it was reopened or left idle. Without a PIN set it does nothing, so the first sign-in is never blocked;
 * the home screen asks for one, and reopening with no connection is only allowed for a device that has one.
 */
export function LockGate({ children }: { children: React.ReactNode }) {
  const { user, signOut, offlineSession } = useAuth();
  const account = user?.accountKey ?? "";
  const [locked, setLocked] = React.useState(false);
  const [checked, setChecked] = React.useState(false);
  const unlocked = React.useRef(false);

  // A page reloaded while the server cannot be reached always asks for the PIN: nobody has checked this sign-in yet.
  React.useEffect(() => {
    if (!API_MODE || !account) { setChecked(true); return; }
    setLocked(hasPin(account) && (!isOpen() || (offlineSession && !unlocked.current)));
    setChecked(true);
  }, [account, offlineSession]);

  // Idle: no touch, key or scan for a while, or the app was hidden for that long.
  React.useEffect(() => {
    const min = lockMinutes();
    if (!API_MODE || !account || !min) return;
    let last = Date.now(), hiddenAt = 0;
    const touch = () => { last = Date.now(); };
    const lockNow = () => { if (hasPin(account)) { setOpen(false); setLocked(true); } };
    const timer = setInterval(() => { if (Date.now() - last > min * 60_000) lockNow(); }, 15_000);
    const vis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > min * 60_000) lockNow();
    };
    const ev = ["pointerdown", "keydown", "touchstart"] as const;
    ev.forEach((e) => window.addEventListener(e, touch, true));
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(timer); ev.forEach((e) => window.removeEventListener(e, touch, true)); document.removeEventListener("visibilitychange", vis); };
  }, [account]);

  if (!checked) return null;
  if (locked) return <LockScreen account={account} name={user?.name ?? ""} onOpen={() => { unlocked.current = true; setOpen(true); setLocked(false); }} onWipe={() => { setOpen(false); setLocked(false); signOut(); }} onSignOut={() => { setLocked(false); signOut(); }} />;
  return <>{children}</>;
}

function LockScreen({ account, name, onOpen, onWipe, onSignOut }: { account: string; name: string; onOpen: () => void; onWipe: () => void; onSignOut: () => void }) {
  const [pin, setP] = React.useState("");
  const [msg, setMsg] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !pin) return;
    setBusy(true);
    const r = await checkPin(account, pin);
    setBusy(false);
    setP("");
    if (r.ok) return onOpen();
    if ("wiped" in r) return onWipe();
    setMsg(t("Wrong PIN. {n} tries left before this device signs out and forgets its saved data.", { n: r.left }));
  };
  return (
    <form onSubmit={submit} data-testid="lock-screen" className="space-y-4 rounded-xl border-2 p-4 text-center">
      <Lock className="mx-auto size-8" aria-hidden />
      <h2 className="text-lg font-bold">{t("Locked")}</h2>
      <p className="text-sm text-muted-foreground">{name}</p>
      <input autoFocus inputMode="numeric" type="password" autoComplete="off" aria-label={t("PIN")} value={pin} onChange={(e) => setP(e.target.value.replace(/\D/g, "").slice(0, 8))} className="h-14 w-full rounded-lg border-2 bg-background text-center font-mono text-2xl tracking-widest" />
      {msg && <p role="alert" className="text-sm text-danger-text">{msg}</p>}
      <BigButton type="submit" disabled={busy || pin.length < 4}>{t("Unlock")}</BigButton>
      <button type="button" onClick={onSignOut} className="text-sm underline">{t("Forgot the PIN? Sign out")}</button>
    </form>
  );
}

/** Home-screen card that asks for a PIN once. */
export function PinSetup() {
  const { user, offlineSession } = useAuth();
  const account = user?.accountKey ?? "";
  const [has, setHas] = React.useState(true);
  const [open, setOpenForm] = React.useState(false);
  const [a, setA] = React.useState(""), [b, setB] = React.useState("");
  const [err, setErr] = React.useState("");
  React.useEffect(() => { setHas(!API_MODE || !account || hasPin(account)); }, [account]);
  if (has || offlineSession) return null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const weak = weakPin(a);
    if (weak) return setErr(t(weak));
    if (a !== b) return setErr(t("The two PINs are different."));
    if (!(await setPin(account, a))) return setErr(t("This device could not save the PIN."));
    setOpen(true); setHas(true);
  };
  if (!open) return (
    <button type="button" data-testid="pin-setup" onClick={() => setOpenForm(true)} className="flex w-full items-center gap-2 rounded-xl border-2 border-warning bg-warning-soft p-3 text-left text-sm font-semibold text-warning-text">
      <Lock className="size-5 shrink-0" aria-hidden />{t("Set a PIN: it locks this device when idle, and lets it reopen with no connection.")}
    </button>
  );
  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border-2 p-3">
      <label className="block text-sm font-semibold">{t("Choose a PIN (4 to 8 digits)")}
        <input inputMode="numeric" type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, "").slice(0, 8))} aria-label={t("New PIN")} className="mt-1 h-12 w-full rounded-lg border-2 bg-background text-center font-mono text-xl tracking-widest" />
      </label>
      <label className="block text-sm font-semibold">{t("Repeat the PIN")}
        <input inputMode="numeric" type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, "").slice(0, 8))} aria-label={t("Repeat PIN")} className="mt-1 h-12 w-full rounded-lg border-2 bg-background text-center font-mono text-xl tracking-widest" />
      </label>
      {err && <p role="alert" className="text-sm text-danger-text">{err}</p>}
      <BigButton type="submit">{t("Save PIN")}</BigButton>
      <p className="text-xs text-muted-foreground">{t("After {n} wrong tries the device signs out and forgets its saved data.", { n: MAX_TRIES })}</p>
    </form>
  );
}
