// Builds out/events.json: every sound event with its time (seconds) in the final 10:00 video.
import fs from "node:fs";
import { buildTimeline, FPS } from "../src/config";
import changes from "../src/changes.json";

const T = buildTimeline();
type Ev = { t: number; type: string; n?: number; i?: number };
const ev: Ev[] = [];
const ch = changes as Record<string, Record<string, number | null>>;

// Typing bursts (clip, first key time in the raw clip, key count, seconds between keys). Verified against footage frames.
const TYPING: Record<string, [number, number, number][]> = {
  c00_intro: [[4.85, 11, 0.07], [7.49, 15, 0.07]],
  c02_stock: [[9.2, 6, 0.07]],
  c03_map: [[28.8, 9, 0.09]],
  c07_accuracy: [[40.4, 10, 0.07]],
  c11_anywhere: [[4.82, 9, 0.08]],
};
// Scanner beeps (raw clip time of the Enter key) and extra success moments not covered by detected changes.
const BEEPS: Record<string, number[]> = { c06_pick: [18.75, 23.7] };
const DINGS: Record<string, (number | string)[]> = {
  c04_inbound: ["posted"], c05_orders: [32.0], c06_pick: [52.4], c06b_ship: ["label"], c07_accuracy: ["scheduled"],
  c08_exceptions: ["requested", "authorized", "restocked"],
};
const NO_CLICK = new Set(["charts", "bottom", "zones", "hover", "cold", "voice", "login", "dashboard", "mobile-dashboard", "floorplan", "sim-wave", "sim-partial"]);

for (const c of T.chapters) {
  const cs = c.start / FPS;
  ev.push({ t: cs, type: "chapter", i: c.index });
  ev.push({ t: cs + 0.25, type: "banner" });
  c.segs.forEach((s) => {
    const ss = cs + s.start / FPS;
    if (s.seg.kind === "card") {
      ev.push({ t: ss, type: s.seg.variant === "close" ? "close" : s.seg.variant === "ai" ? "shimmer" : "riser" });
      return;
    }
    const { clip, from, to, marks } = s.seg;
    const map = (t: number) => ss + (t - from) / s.rate;
    const inside = (t: number) => t >= from && t <= to;
    // clicks: the instant the screen reacts (detected), slightly before it
    for (const m of marks) {
      const d = ch[clip]?.[m.label];
      if (d != null && !NO_CLICK.has(m.label) && inside(d)) ev.push({ t: map(d - 0.1), type: "click" });
    }
    (TYPING[clip] ?? []).forEach(([t0, n, dt]) => { if (inside(t0)) for (let k = 0; k < n; k++) ev.push({ t: map(t0 + k * dt), type: "key", i: k }); });
    (BEEPS[clip] ?? []).forEach((t) => { if (inside(t)) ev.push({ t: map(t), type: "beep" }); });
    (DINGS[clip] ?? []).forEach((d) => { const t = typeof d === "number" ? d : ch[clip]?.[d]; if (t != null && inside(t)) ev.push({ t: map(t + 0.05), type: "ding" }); });
    // soft swipe when a new caption slides in
    s.caps.forEach((cap, i) => { if (i > 0) ev.push({ t: ss + cap.start / FPS, type: "swipe" }); });
  });
  // feature check pops: pitch rises through the chapter
  let k = 0;
  c.segs.forEach((s) => s.caps.forEach((cap) => cap.ticks?.forEach(() => { ev.push({ t: cs + (s.start + cap.start) / FPS + 0.35, type: "pop", n: k++ }); })));
}
ev.sort((a, b) => a.t - b.t);
fs.writeFileSync("out/events.json", JSON.stringify({ total: T.total / FPS, events: ev }));
const count: Record<string, number> = {};
ev.forEach((e) => (count[e.type] = (count[e.type] ?? 0) + 1));
console.log("events", ev.length, JSON.stringify(count));
