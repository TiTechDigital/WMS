import React, { useMemo } from "react";
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from "remotion";
import { BRAND, CONTACT, FPS, buildTimeline, type TCap, type TChapter, type TSeg } from "./config";

// Optional audio: put files in public/audio and set these (leave null for silent).
const VOICEOVER: string | null = null; // e.g. "audio/voiceover.mp3"
const MUSIC: string | null = null; // e.g. "audio/music.mp3"

const FONT = `"Geist", system-ui, -apple-system, "Segoe UI", sans-serif`;
const FR = { x: 40, y: 76, w: 1536, chrome: 30, h: 864 }; // product frame
const PANEL = { x: 1596, y: 76, w: 284, h: 894 };
const CAP = { x: 40, y: 988, w: 1840, h: 76 };

const T = buildTimeline();
const featureTick = new Map<string, number>(); // feature -> absolute frame it is first shown
T.chapters.forEach((c) => c.segs.forEach((s) => s.caps.forEach((cap) => cap.ticks?.forEach((f) => { const a = c.start + s.start + cap.start; if (!featureTick.has(f) || featureTick.get(f)! > a) featureTick.set(f, a); }))));

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = Easing.bezier(0.4, 0, 0.2, 1);
const mmss = (fr: number) => { const s = Math.floor(fr / FPS); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

export const Main: React.FC = () => (
  <AbsoluteFill style={{ fontFamily: FONT, background: BRAND.navy, color: "#fff" }}>
    <style>{[400, 500, 600, 700].map((w, i) => `@font-face{font-family:"Geist";font-weight:${w};src:url(${staticFile(`fonts/Geist-${["Regular", "Medium", "SemiBold", "Bold"][i]}.woff2`)}) format("woff2");}`).join("")}</style>
    <AbsoluteFill style={{ background: `radial-gradient(1200px 700px at 20% 0%, #14264a 0%, ${BRAND.navy} 60%)` }} />
    {VOICEOVER && <Audio src={staticFile(VOICEOVER)} />}
    {MUSIC && <Audio src={staticFile(MUSIC)} volume={0.12} />}
    {T.chapters.map((c) => (
      <Sequence key={c.ch.id} from={c.start} durationInFrames={c.dur}>
        <ChapterView c={c} />
      </Sequence>
    ))}
  </AbsoluteFill>
);

const ChapterView: React.FC<{ c: TChapter }> = ({ c }) => {
  const lf = useCurrentFrame();
  const abs = c.start + lf;
  const active = c.segs.find((s) => lf >= s.start && lf < s.start + s.dur) ?? c.segs[c.segs.length - 1];
  const isCard = active.seg.kind === "card";
  return (
    <AbsoluteFill>
      {c.segs.map((s, i) => (
        <Sequence key={i} from={s.start} durationInFrames={s.dur}>
          {s.seg.kind === "card" ? <CardView s={s} /> : <ClipView s={s} chapter={c} first={i === 0} />}
        </Sequence>
      ))}
      <TopBar abs={abs} chapter={c} />
      {!isCard && <Panel abs={abs} c={c} />}
      {!isCard && <CaptionBar c={c} seg={active} lf={lf - active.start} />}
    </AbsoluteFill>
  );
};

// ── product footage ──────────────────────────────────────────────────────────
const ClipView: React.FC<{ s: TSeg; chapter: TChapter; first: boolean }> = ({ s, chapter, first }) => {
  const f = useCurrentFrame();
  const seg = s.seg as Extract<TSeg["seg"], { kind: "clip" }>;
  const caps = s.caps;
  let idx = -1;
  caps.forEach((c, i) => { if (f >= c.start) idx = i; });
  const cur = idx >= 0 ? caps[idx] : undefined;
  const prev = idx > 0 ? caps[idx - 1] : undefined;
  const base: [number, number, number] = [0.5, 0.5, 1];
  const z1 = cur?.zoom ?? base;
  const z0 = prev?.zoom ?? base;
  const k = cur ? ease(clamp((f - cur.start) / 28)) : 1;
  const sc = z0[2] + (z1[2] - z0[2]) * k;
  const cx = z0[0] + (z1[0] - z0[0]) * k;
  const cy = z0[1] + (z1[1] - z0[1]) * k;
  const W = seg.phone ? 400 : FR.w, H = FR.h;
  const tx = clamp(W / 2 - cx * W * sc, W - W * sc, 0);
  const ty = clamp(H / 2 - cy * H * sc, H - H * sc, 0);
  const enter = spring({ frame: first ? f : 100, fps: FPS, config: { damping: 200 } });
  const fast = s.rate >= 1.35;
  const src = staticFile(`clips/${seg.clip}.mp4`);
  return (
    <AbsoluteFill style={{ opacity: interpolate(f, [0, 10], [0, 1], { extrapolateRight: "clamp" }), transform: `translateY(${(1 - enter) * 14}px)` }}>
      <div style={{ position: "absolute", left: FR.x, top: FR.y, width: FR.w, height: FR.chrome + FR.h, borderRadius: 16, overflow: "hidden", background: "#fff", boxShadow: "0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.08)" }}>
        <div style={{ height: FR.chrome, background: "#1b2438", display: "flex", alignItems: "center", gap: 8, padding: "0 14px" }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => <span key={c} style={{ width: 11, height: 11, borderRadius: 9, background: c }} />)}
          <span style={{ marginLeft: 14, fontSize: 13, color: "#9aa7bf", letterSpacing: 0.2 }}>Stokka WMS</span>
        </div>
        <div style={{ position: "absolute", top: FR.chrome, left: 0, width: FR.w, height: FR.h, overflow: "hidden", background: seg.phone ? `linear-gradient(135deg,#dbe7ff,#f4f7ff)` : "#fff" }}>
          {seg.phone ? (
            <>
              <div style={{ position: "absolute", left: 90, top: 70, width: 520, fontSize: 40, fontWeight: 700, color: BRAND.ink, lineHeight: 1.15 }}>The same screens,<br />sized for a phone.</div>
              <div style={{ position: "absolute", left: 90, top: 210, width: 460, fontSize: 20, color: "#475569", lineHeight: 1.5 }}>Pick, check stock and approve work from the floor. Install it like an app. It keeps working if the signal drops.</div>
              <div style={{ position: "absolute", left: 800, top: 12, width: 402, height: 840, overflow: "hidden", borderRadius: 38, border: "10px solid #0b1220", boxShadow: "0 30px 60px rgba(15,23,42,.35)", background: "#fff" }}>
                <div style={{ position: "absolute", left: 0, top: 0, width: 400, height: 820, overflow: "hidden" }}>
                  <div style={{ transform: `translate(${tx}px, ${ty}px) scale(${sc})`, transformOrigin: "0 0", width: 400, height: 820 }}>
                    <OffthreadVideo src={src} startFrom={Math.round(seg.from * FPS)} playbackRate={s.rate} muted style={{ width: 400, height: 867, objectFit: "cover", objectPosition: "top" }} />
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div style={{ transform: `translate(${tx}px, ${ty}px) scale(${sc})`, transformOrigin: "0 0", width: FR.w, height: FR.h, position: "relative" }}>
              <OffthreadVideo src={src} startFrom={Math.round(seg.from * FPS)} playbackRate={s.rate} muted style={{ width: FR.w, height: FR.h }} />
              {cur?.ring && <Ring r={cur.ring} f={f - cur.start} end={cur.end - cur.start} />}
            </div>
          )}
        </div>
      </div>
      {fast && (
        <div style={{ position: "absolute", left: FR.x + FR.w - 190, top: FR.y + FR.chrome + 16, padding: "7px 14px", borderRadius: 999, background: "rgba(11,18,32,.82)", border: "1px solid rgba(255,255,255,.2)", fontSize: 16, fontWeight: 600 }}>⏩ Fast-forward ×{s.rate.toFixed(1)}</div>
      )}
      {first && f < 90 && <ChapterBanner c={chapter} f={f} />}
    </AbsoluteFill>
  );
};

const Ring: React.FC<{ r: [number, number, number, number]; f: number; end: number }> = ({ r, f, end }) => {
  const a = clamp(f / 10) * clamp((end - f) / 10);
  const pulse = 0.5 + 0.5 * Math.sin(f / 7);
  return (
    <div style={{ position: "absolute", left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, border: `4px solid ${BRAND.blue}`, borderRadius: 12, boxShadow: `0 0 ${14 + pulse * 18}px rgba(37,99,235,${0.45 + pulse * 0.3})`, opacity: a, pointerEvents: "none" }} />
  );
};

const ChapterBanner: React.FC<{ c: TChapter; f: number }> = ({ c, f }) => {
  const p = spring({ frame: f, fps: FPS, config: { damping: 18, stiffness: 120 } });
  const out = clamp((90 - f) / 14);
  return (
    <div style={{ position: "absolute", left: FR.x + 28, top: FR.y + FR.chrome + FR.h - 128, transform: `translateX(${(1 - p) * -60}px)`, opacity: Math.min(p, out), background: "rgba(11,18,32,.92)", borderLeft: `6px solid ${BRAND.blue}`, borderRadius: 10, padding: "16px 28px 16px 22px", boxShadow: "0 12px 40px rgba(0,0,0,.4)" }}>
      <div style={{ fontSize: 15, letterSpacing: 2, textTransform: "uppercase", color: "#7ea3ff", fontWeight: 600 }}>Chapter {c.index + 1} of {T.chapters.length - 1 || 1}</div>
      <div style={{ fontSize: 34, fontWeight: 700, marginTop: 2 }}>{c.ch.title}</div>
      <div style={{ fontSize: 18, color: "#aeb9cf", marginTop: 2 }}>{c.ch.plain}</div>
    </div>
  );
};

// ── overlays ─────────────────────────────────────────────────────────────────
const TopBar: React.FC<{ abs: number; chapter: TChapter }> = ({ abs, chapter }) => {
  const done = T.features.filter((x) => (featureTick.get(x) ?? Infinity) <= abs).length;
  return (
    <div style={{ position: "absolute", left: 40, right: 40, top: 0, height: 64, display: "flex", alignItems: "center", gap: 22 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, width: 250 }}>
        <Img src={staticFile("icon.svg")} style={{ width: 30, height: 30, borderRadius: 7 }} />
        <span style={{ fontSize: 22, fontWeight: 700 }}>Stokka <span style={{ fontWeight: 400, color: "#8fa0c0" }}>WMS</span></span>
      </div>
      <div style={{ flex: 1, display: "flex", gap: 5 }}>
        {T.chapters.map((c) => {
          const p = clamp((abs - c.start) / c.dur);
          return (
            <div key={c.ch.id} style={{ flex: c.dur, height: 6, borderRadius: 4, background: "rgba(255,255,255,.14)", overflow: "hidden" }}>
              <div style={{ width: `${p * 100}%`, height: "100%", background: c === chapter || p >= 1 ? BRAND.blue : "#3b4a6b" }} />
            </div>
          );
        })}
      </div>
      <div style={{ width: 330, textAlign: "right", fontSize: 17, color: "#aeb9cf", fontVariantNumeric: "tabular-nums" }}>
        <span style={{ color: "#fff", fontWeight: 600 }}>{done}/{T.features.length}</span> features covered · {mmss(abs)} / {mmss(T.total)}
      </div>
    </div>
  );
};

const Panel: React.FC<{ abs: number; c: TChapter }> = ({ abs, c }) => (
  <div style={{ position: "absolute", left: PANEL.x, top: PANEL.y, width: PANEL.w, height: PANEL.h, borderRadius: 16, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.1)", padding: "22px 20px", boxSizing: "border-box" }}>
    <div style={{ fontSize: 13, letterSpacing: 2, textTransform: "uppercase", color: "#7ea3ff", fontWeight: 600 }}>Chapter {c.index + 1}</div>
    <div style={{ fontSize: 25, fontWeight: 700, lineHeight: 1.2, marginTop: 6 }}>{c.ch.title}</div>
    <div style={{ fontSize: 16, color: "#aeb9cf", marginTop: 6, marginBottom: 22 }}>{c.ch.plain}</div>
    {c.ch.modules.map((m) => {
      const on = (featureTick.get(m) ?? Infinity) <= abs;
      const age = abs - (featureTick.get(m) ?? 0);
      const pop = on ? spring({ frame: age, fps: FPS, config: { damping: 12, stiffness: 180 } }) : 0;
      return (
        <div key={m} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", opacity: on ? 1 : 0.45 }}>
          <div style={{ width: 24, height: 24, borderRadius: 12, flex: "none", background: on ? BRAND.blue : "transparent", border: on ? "none" : "2px solid rgba(255,255,255,.35)", display: "grid", placeItems: "center", transform: `scale(${on ? 0.7 + 0.3 * pop : 1})` }}>
            {on && <svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          </div>
          <span style={{ fontSize: 18, fontWeight: on ? 600 : 400, lineHeight: 1.2 }}>{m}</span>
        </div>
      );
    })}
  </div>
);

const CaptionBar: React.FC<{ c: TChapter; seg: TSeg; lf: number }> = ({ seg, lf }) => {
  let idx = -1;
  seg.caps.forEach((cap, i) => { if (lf >= cap.start) idx = i; });
  const cap: TCap | undefined = seg.caps[Math.max(0, idx)];
  if (!cap) return null;
  const local = lf - cap.start;
  const a = clamp(local / 8) * clamp((cap.end - lf) / 6);
  const rise = (1 - ease(clamp(local / 12))) * 14;
  return (
    <div style={{ position: "absolute", left: CAP.x, top: CAP.y, width: CAP.w, height: CAP.h, borderRadius: 14, background: "rgba(11,18,32,.88)", border: "1px solid rgba(255,255,255,.1)", display: "flex", alignItems: "center", padding: "0 34px", boxSizing: "border-box", overflow: "hidden" }}>
      <div style={{ width: 8, height: 38, borderRadius: 4, background: BRAND.blue, marginRight: 22, flex: "none" }} />
      <div style={{ fontSize: 38, fontWeight: 600, letterSpacing: -0.3, opacity: a, transform: `translateY(${rise}px)`, whiteSpace: "nowrap" }}>{cap.text}</div>
    </div>
  );
};

// ── full-screen cards ────────────────────────────────────────────────────────
const CardView: React.FC<{ s: TSeg }> = ({ s }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const seg = s.seg as Extract<TSeg["seg"], { kind: "card" }>;
  const p = spring({ frame: f, fps, config: { damping: 200 } });
  const out = clamp((s.dur - f) / 10);
  const items = seg.items ?? [];
  const bg = seg.variant === "close" ? `radial-gradient(900px 600px at 50% 30%, #1b3a8a 0%, ${BRAND.navy} 70%)` : `linear-gradient(135deg, ${BRAND.navy} 0%, #12275a 100%)`;
  return (
    <AbsoluteFill style={{ background: bg, opacity: Math.min(clamp(f / 8), out), alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 1400, textAlign: seg.variant === "close" ? "center" : "left", transform: `translateY(${(1 - p) * 30}px)` }}>
        {seg.variant === "close" && <Img src={staticFile("icon.svg")} style={{ width: 96, height: 96, borderRadius: 22, marginBottom: 28 }} />}
        {seg.variant === "ai" && <div style={{ fontSize: 18, letterSpacing: 3, color: "#7ea3ff", fontWeight: 600, marginBottom: 14, textTransform: "uppercase" }}>Built-in assistant</div>}
        <div style={{ fontSize: seg.variant === "close" ? 92 : 72, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1.5 }}>{seg.title}</div>
        {seg.sub && <div style={{ fontSize: 30, color: "#b9c6e0", marginTop: 26, lineHeight: 1.4, maxWidth: 1150, marginLeft: seg.variant === "close" ? "auto" : 0, marginRight: seg.variant === "close" ? "auto" : 0 }}>{seg.sub}</div>}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 44, justifyContent: seg.variant === "close" ? "center" : "flex-start" }}>
          {items.map((it, i) => {
            const pi = spring({ frame: f - 18 - i * 6, fps, config: { damping: 15, stiffness: 140 } });
            return <div key={it} style={{ padding: "14px 26px", borderRadius: 999, background: seg.variant === "ai" ? "rgba(37,99,235,.25)" : "rgba(255,255,255,.1)", border: "1px solid rgba(255,255,255,.2)", fontSize: 26, fontWeight: 500, opacity: clamp(pi), transform: `translateY(${(1 - clamp(pi)) * 18}px)` }}>{it}</div>;
          })}
        </div>
        {seg.variant === "close" && CONTACT.length > 0 && <div style={{ marginTop: 46, fontSize: 28, color: "#cfd9ee" }}>{CONTACT.map((l) => <div key={l}>{l}</div>)}</div>}
      </div>
    </AbsoluteFill>
  );
};
