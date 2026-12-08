"use client";

import * as React from "react";
import { codeAt, groupCode, parseSetup, secondsLeft, type Account } from "@/lib/authenticator/totp";
import { loadAccounts, saveAccounts } from "@/lib/authenticator/vault";

type InstallEvent = Event & { prompt: () => Promise<void> };
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

function Brand() {
  return (
    <div className="flex items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/authenticatorapp/icon.svg" alt="" width={40} height={40} className="rounded-lg" />
      <div>
        <h1 className="text-base font-semibold leading-tight text-white">TiTechAuth</h1>
        <p className="text-xs text-[#b7c0c9]">by TiTech Digital</p>
      </div>
    </div>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" lang="en" data-no-i18n className="min-h-[100dvh] bg-[#101923] px-4 pb-10 pt-[max(1.5rem,env(safe-area-inset-top))] text-white">
      <div className="mx-auto w-full max-w-md space-y-5">
        <Brand />
        {children}
      </div>
    </main>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#38BDF8] text-xs font-bold text-[#101923]">{n}</span>
      <span className="pt-0.5 text-sm text-white/90">{children}</span>
    </li>
  );
}

function InstallGate({ onBypass }: { onBypass: () => void }) {
  const [ios, setIos] = React.useState(false);
  const [prompt, setPrompt] = React.useState<InstallEvent | null>(null);
  React.useEffect(() => {
    setIos(isIos());
    const h = (e: Event) => { e.preventDefault(); setPrompt(e as InstallEvent); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  return (
    <Frame>
      <section className="rounded-xl bg-white/5 p-5 ring-1 ring-white/10">
        <h2 className="text-lg font-semibold">Add this app to your home screen</h2>
        <p className="mt-1 text-sm text-white/70">Your codes are stored inside the app on this phone. Install it first, then add your accounts from the home screen icon, so they are never lost with a browser tab.</p>
        {prompt ? (
          <button type="button" onClick={() => prompt.prompt()} className="mt-4 w-full rounded-lg bg-[#38BDF8] py-3 text-sm font-semibold text-[#101923]">Add to home screen</button>
        ) : (
          <ol className="mt-4 space-y-3">
            {ios ? (
              <>
                <Step n={1}>Open this page in <b>Safari</b>.</Step>
                <Step n={2}>Tap the <b>Share</b> button (the square with an arrow).</Step>
                <Step n={3}>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</Step>
              </>
            ) : (
              <>
                <Step n={1}>Open the browser menu (<b>⋮</b> or the install icon in the address bar).</Step>
                <Step n={2}>Choose <b>Install app</b> or <b>Add to Home screen</b>.</Step>
              </>
            )}
            <Step n={ios ? 4 : 3}>Open <b>TiTechAuth</b> from your home screen.</Step>
          </ol>
        )}
      </section>
      <button type="button" onClick={onBypass} className="w-full text-center text-xs text-white/50 underline underline-offset-2">Use it in this browser instead (not recommended)</button>
    </Frame>
  );
}

function AddAccount({ onAdd, onClose }: { onAdd: (a: Account) => void; onClose: () => void }) {
  const [text, setText] = React.useState("");
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState("");
  const [scanning, setScanning] = React.useState(false);
  const video = React.useRef<HTMLVideoElement>(null);
  // Refs keep the camera effect from restarting whenever the parent re-renders or a field changes.
  const latest = React.useRef({ onAdd, name });
  latest.current = { onAdd, name };

  const accept = React.useCallback((raw: string, fallbackName: string) => {
    try {
      const p = parseSetup(raw, fallbackName);
      latest.current.onAdd({ ...p, id: crypto.randomUUID() });
    } catch (e) { setError((e as Error).message); }
  }, []);

  const decode = React.useCallback(async (data: ImageData) => {
    const { default: jsQR } = await import("jsqr");
    return jsQR(data.data, data.width, data.height)?.data ?? null;
  }, []);

  React.useEffect(() => {
    if (!scanning) return;
    let stop = false, stream: MediaStream | null = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        const v = video.current;
        if (!v) return;
        v.srcObject = stream;
        await v.play();
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        const tick = async () => {
          if (stop) return;
          if (v.videoWidth) {
            canvas.width = v.videoWidth; canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0);
            const found = await decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
            if (found) { stop = true; setScanning(false); accept(found, latest.current.name); return; }
          }
          setTimeout(tick, 150);
        };
        tick();
      } catch {
        setScanning(false);
        setError("The camera could not be opened. Allow camera access, choose a QR picture, or type the setup key instead.");
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [scanning, decode, accept]);

  const fromPicture = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      const bmp = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bmp.width; canvas.height = bmp.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const found = await decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (!found) { setError("No QR code was found in that picture."); return; }
      accept(found, name);
    } catch { setError("That picture could not be read."); }
  };

  const field = "w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#38BDF8]";
  return (
    <section className="space-y-3 rounded-xl bg-white/5 p-5 ring-1 ring-white/10">
      <h2 className="text-base font-semibold">Add an account</h2>
      {scanning ? (
        <div className="space-y-2">
          <video ref={video} playsInline muted className="aspect-square w-full rounded-lg bg-black object-cover" />
          <button type="button" onClick={() => setScanning(false)} className="w-full rounded-lg border border-white/20 py-2.5 text-sm">Stop scanning</button>
        </div>
      ) : (
        <>
          <button type="button" onClick={() => { setError(""); setScanning(true); }} className="w-full rounded-lg bg-[#38BDF8] py-3 text-sm font-semibold text-[#101923]">Scan the QR code</button>
          <label className="block w-full cursor-pointer rounded-lg border border-white/20 py-2.5 text-center text-sm">
            Choose a QR picture
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => fromPicture(e.target.files?.[0])} />
          </label>
          <p className="text-center text-xs text-white/50">or type it in</p>
          <input className={field} placeholder="Name (for example Stokka, me@company.it)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Account name" />
          <input className={field} placeholder="Setup key" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} aria-label="Setup key or otpauth link" />
          <button type="button" onClick={() => { setError(""); accept(text, name); }} className="w-full rounded-lg border border-white/20 py-2.5 text-sm font-medium">Add with this key</button>
        </>
      )}
      {error && <p role="alert" className="text-sm text-[#ff9b9b]">{error}</p>}
      <button type="button" onClick={onClose} className="w-full text-center text-xs text-white/50 underline underline-offset-2">Cancel</button>
    </section>
  );
}

function Row({ a, now, onRemove }: { a: Account; now: number; onRemove: () => void }) {
  const [code, setCode] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const [sure, setSure] = React.useState(false);
  const counter = Math.floor(now / 1000 / a.period);
  React.useEffect(() => { let live = true; codeAt(a, counter * a.period * 1000).then((c) => live && setCode(c)).catch(() => live && setCode("")); return () => { live = false; }; }, [a, counter]);
  const left = secondsLeft(a.period, now);
  const copy = async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked: the code is on screen */ } };
  return (
    <li className="rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{a.issuer || a.name}</p>
          {a.issuer && <p className="truncate text-xs text-white/50">{a.name}</p>}
        </div>
        <button type="button" onClick={() => (sure ? onRemove() : setSure(true))} onBlur={() => setSure(false)} className={`shrink-0 text-xs ${sure ? "font-semibold text-[#ff9b9b]" : "text-white/40"}`}>{sure ? "Tap again to delete" : "Delete"}</button>
      </div>
      <button type="button" onClick={copy} className="mt-2 flex w-full items-center justify-between" aria-label={`Code for ${a.issuer || a.name}. Tap to copy.`}>
        <span className={`font-mono text-4xl font-semibold tracking-widest ${left <= 5 ? "text-[#38BDF8]" : "text-white"}`}>{code ? groupCode(code) : "······"}</span>
        <span className="text-xs text-white/50">{copied ? "Copied" : `${left}s`}</span>
      </button>
      <div className="mt-2 h-1 overflow-hidden rounded bg-white/10"><div className="h-full rounded bg-[#38BDF8] transition-[width] duration-200" style={{ width: `${(left / a.period) * 100}%` }} /></div>
    </li>
  );
}

export function AuthenticatorApp() {
  const [ready, setReady] = React.useState(false);
  const [installed, setInstalled] = React.useState(false);
  const [bypass, setBypass] = React.useState(false);
  const [accounts, setAccounts] = React.useState<Account[]>([]);
  const [adding, setAdding] = React.useState(false);
  const [problem, setProblem] = React.useState("");
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    setInstalled(isStandalone());
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/authenticatorapp-sw.js", { scope: "/authenticatorapp" }).catch(() => undefined);
    loadAccounts().then((l) => { setAccounts(l); setAdding(l.length === 0); }).catch(() => setProblem("This browser cannot keep your accounts safely (private mode or storage blocked).")).finally(() => setReady(true));
  }, []);
  React.useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);

  const persist = async (next: Account[]) => {
    setAccounts(next);
    try { await saveAccounts(next); setProblem(""); } catch { setProblem("Could not save. Your accounts will be lost when you close the app."); }
  };

  if (!ready) return <Frame><p className="text-sm text-white/60">Loading…</p></Frame>;
  if (!installed && !bypass) return <InstallGate onBypass={() => setBypass(true)} />;
  return (
    <Frame>
      {problem && <p role="alert" className="rounded-lg bg-[#ff9b9b]/10 p-3 text-sm text-[#ff9b9b]">{problem}</p>}
      {adding ? (
        <AddAccount onAdd={(a) => { void persist([...accounts, a]); setAdding(false); }} onClose={() => setAdding(false)} />
      ) : (
        <>
          <ul className="space-y-3">{accounts.map((a) => <Row key={a.id} a={a} now={now} onRemove={() => void persist(accounts.filter((x) => x.id !== a.id))} />)}</ul>
          <button type="button" onClick={() => setAdding(true)} className="w-full rounded-lg bg-[#38BDF8] py-3 text-sm font-semibold text-[#101923]">Add an account</button>
        </>
      )}
      <p className="text-center text-xs leading-relaxed text-white/40">Codes are made on this device and work offline. They are not backed up: keep each setup key somewhere safe, or you will need to set the account up again if you lose this phone.</p>
    </Frame>
  );
}
