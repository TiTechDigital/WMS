export type VoiceCommand =
  | { type: "location"; value: string }
  | { type: "confirm"; qty?: number }
  | { type: "skip" }
  | { type: "short"; qty: number }
  | { type: "repeat" }
  | { type: "unknown"; heard: string };

const WORDS: Record<string, string> = { zero: "0", oh: "0", one: "1", two: "2", to: "2", too: "2", three: "3", four: "4", for: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20" };
const LETTERS: Record<string, string> = { alpha: "A", bravo: "B", charlie: "C", delta: "D", echo: "E", foxtrot: "F" };

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
const num = (t: string[]) => {
  if (!t.length) return undefined;
  const joined = t.map((w) => WORDS[w] ?? (/^\d+$/.test(w) ? w : "")).join("");
  return /^\d+$/.test(joined) && joined.length <= 4 ? Number(joined) : undefined;
};

/**
 * Turn what a speech recogniser heard into a pick command.
 * "location zero one zero one", "check 0101", "ready", "five", "short three", "skip", "repeat".
 */
export function parseVoiceCommand(heard: string): VoiceCommand {
  const t = tokens(heard);
  if (!t.length) return { type: "unknown", heard };
  const [head, ...rest] = t;
  if (["location", "check", "aisle", "bin"].includes(head)) {
    const v = rest.map((w) => LETTERS[w] ?? WORDS[w] ?? (/^[a-z0-9-]+$/.test(w) ? w.toUpperCase() : "")).join("").replace(/-/g, "");
    return v ? { type: "location", value: v } : { type: "unknown", heard };
  }
  if (["skip", "next"].includes(head) && rest.length === 0) return { type: "skip" };
  if (["repeat", "again", "say"].includes(head)) return { type: "repeat" };
  if (head === "short") { const q = num(rest); return q === undefined ? { type: "unknown", heard } : { type: "short", qty: q }; }
  if (["ready", "confirm", "picked", "done", "okay", "ok"].includes(head) && rest.length === 0) return { type: "confirm" };
  if (["quantity", "pick", "picked"].includes(head)) { const q = num(rest); return q === undefined ? { type: "unknown", heard } : { type: "confirm", qty: q }; }
  const q = num(t);
  if (q !== undefined) return { type: "confirm", qty: q };
  return { type: "unknown", heard };
}

export const promptFor = (l: { locationCode: string; quantity: number; picked: number; sku: string }) =>
  `Go to ${l.locationCode.split("-").slice(-4).join(" ")}. Pick ${l.quantity - l.picked} of ${l.sku.split("-").join(" ")}.`;
