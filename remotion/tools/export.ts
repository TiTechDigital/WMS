import fs from "node:fs";
import { buildTimeline, FPS, CHAPTERS } from "../src/config";

const T = buildTimeline();
const mmss = (fr: number, ms = false) => {
  const t = fr / FPS, m = Math.floor(t / 60), s = Math.floor(t % 60), msec = Math.round((t - Math.floor(t)) * 1000);
  return ms ? `00:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(msec).padStart(3, "0")}` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};
let md = `# Stokka walkthrough: voiceover script\n\nTotal length: **${mmss(T.total)}** (${T.total} frames @ ${FPS}fps). Plain language, read at a relaxed pace, about 1.5 words per second.\nTimestamps are when each line should *start*. Edit the \`say\` fields in \`src/config.ts\`, then re-run \`npm run export\`.\n\n`;
let srt = ""; let n = 1;
const first = new Map<string, { at: number; ch: string }>();
const lines: { at: number; end: number; say: string; chapter: string }[] = [];
for (const c of T.chapters) {
  md += `## ${c.index + 1}. ${c.ch.title} — ${mmss(c.start)} to ${mmss(c.start + c.dur)}\n\n`;
  for (const s of c.segs) for (const cap of s.caps) {
    const at = c.start + s.start + cap.start, end = c.start + s.start + cap.end;
    md += `- **${mmss(at)}** ${cap.say}\n`;
    lines.push({ at, end, say: cap.say, chapter: c.ch.title });
    cap.ticks?.forEach((f) => { if (!first.has(f)) first.set(f, { at, ch: c.ch.title }); });
  }
  md += "\n";
}
const words = lines.reduce((a, l) => a + l.say.split(/\s+/).length, 0);
md = md.replace("Plain language", `Plain language (${words} words total)`);
for (const l of lines) { srt += `${n++}\n${mmss(l.at, true)} --> ${mmss(Math.min(l.end, l.at + 8 * FPS), true)}\n${l.say}\n\n`; }
let chk = `# Completeness checklist\n\nEvery feature in the product → where it appears in the 10:00 video.\n\n| # | Feature | Chapter | First shown | In video |\n|---|---|---|---|---|\n`;
let i = 1, missing = 0;
for (const f of T.features) { const x = first.get(f); if (!x) missing++; chk += `| ${i++} | ${f} | ${x?.ch ?? "—"} | ${x ? mmss(x.at) : "—"} | ${x ? "yes" : "NO"} |\n`; }
chk += `\n**${T.features.length - missing}/${T.features.length} features shown.**\n`;
// One entry per voiceover line: id, start, available seconds (until the next line starts), text.
const vl = lines.map((l, i) => ({ id: String(i + 1).padStart(3, "0"), start: +(l.at / FPS).toFixed(2), slot: +(((i < lines.length - 1 ? lines[i + 1].at : T.total) - l.at) / FPS).toFixed(2), chapter: l.chapter, text: l.say }));
fs.mkdirSync("voice", { recursive: true });
fs.writeFileSync("voice/lines.json", JSON.stringify(vl, null, 1));
fs.writeFileSync("voice/lines.csv", "id,start_sec,slot_sec,text\n" + vl.map((l) => `${l.id},${l.start},${l.slot},"${l.text.replace(/"/g, '""')}"`).join("\n") + "\n");
fs.writeFileSync("script.md", md);
fs.writeFileSync("stokka-10min.srt", srt);
fs.writeFileSync("CHECKLIST.md", chk);
console.log(`total ${mmss(T.total)} (${T.total} frames), chapters ${CHAPTERS.length}, features ${T.features.length}, missing ${missing}, words ${words}`);
