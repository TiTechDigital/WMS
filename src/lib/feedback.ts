/** Sound and vibration for scans, as on a handheld: a high beep for a good scan, a low double buzz for a bad one. */

const KEY = "wms.scanFeedback";
export interface FeedbackPrefs { sound: boolean; vibrate: boolean }
export function feedbackPrefs(): FeedbackPrefs {
  try { return { sound: true, vibrate: true, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<FeedbackPrefs>) }; } catch { return { sound: true, vibrate: true }; }
}
export function setFeedbackPrefs(p: Partial<FeedbackPrefs>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...feedbackPrefs(), ...p })); } catch { /* storage unavailable */ }
}

export type Tone = "good" | "bad" | "warn" | "done";
/** [frequency Hz, duration ms, pause after ms] */
export const PATTERNS: Record<Tone, [number, number, number][]> = {
  good: [[1800, 90, 0]],
  done: [[1400, 90, 40], [1900, 160, 0]],
  warn: [[900, 160, 0]],
  bad: [[260, 180, 70], [260, 260, 0]],
};
export const VIBRATION: Record<Tone, number[]> = { good: [30], done: [30, 40, 60], warn: [120], bad: [200, 80, 200] };

let ctx: AudioContext | null = null;
export function feedback(tone: Tone) {
  if (typeof window === "undefined") return;
  const p = feedbackPrefs();
  if (p.vibrate) { try { navigator.vibrate?.(VIBRATION[tone]); } catch { /* not supported */ } }
  if (!p.sound) return;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume();
    let at = ctx.currentTime;
    for (const [hz, ms, gap] of PATTERNS[tone]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = tone === "bad" ? "square" : "sine";
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.25, at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, at + ms / 1000);
      o.connect(g).connect(ctx.destination);
      o.start(at); o.stop(at + ms / 1000 + 0.02);
      at += (ms + gap) / 1000;
    }
  } catch { /* audio blocked until a gesture */ }
}
