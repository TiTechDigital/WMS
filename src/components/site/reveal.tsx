"use client";

import { useEffect, useRef, useState } from "react";

/** Fades a block in when it scrolls into view. Without JS or with reduced motion the content is simply visible. */
export function Reveal({ children, className = "", delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(true); return; }
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight) { setShown(true); return; }
    setArmed(true);
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect(); } }, { rootMargin: "0px 0px -8% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} style={delay ? { transitionDelay: `${delay}ms` } : undefined} className={`${armed ? "reveal" : ""} ${shown ? "is-in" : ""} ${className}`}>{children}</div>;
}
