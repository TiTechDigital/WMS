"use client";

import * as React from "react";

/** Loads something from the server, and again when asked, every 30 seconds while the page is open, and when the connection returns. */
export function useLoad<T>(fn: () => Promise<T>, enabled = true) {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const fnRef = React.useRef(fn);
  fnRef.current = fn;
  const reload = React.useCallback(async () => {
    try { setData(await fnRef.current()); setError(null); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, []);
  React.useEffect(() => {
    if (!enabled) return;
    void reload();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 30_000);
    window.addEventListener("online", reload);
    return () => { clearInterval(timer); window.removeEventListener("online", reload); };
  }, [enabled, reload]);
  return { data, error, loading, reload };
}
