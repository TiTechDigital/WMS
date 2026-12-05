/**
 * Turns the assistant's text into safe, structured pieces for the screen. Nothing here produces HTML: the screen renders these
 * pieces as React elements, so text from the model (or from the database it quoted) can never inject markup or script.
 */

export interface Segment { kind: "fact" | "suggestion"; text: string }

/** Splits the answer into plain statements and [[suggestion]] blocks. Works on half-streamed text: an unclosed block counts as a suggestion so far. */
export function splitSuggestions(text: string): Segment[] {
  const out: Segment[] = [];
  let rest = text;
  for (;;) {
    const open = rest.indexOf("[[suggestion]]");
    if (open < 0) break;
    if (open > 0) out.push({ kind: "fact", text: rest.slice(0, open) });
    const after = rest.slice(open + "[[suggestion]]".length);
    const close = after.indexOf("[[/suggestion]]");
    if (close < 0) { out.push({ kind: "suggestion", text: after }); rest = ""; break; }
    out.push({ kind: "suggestion", text: after.slice(0, close) });
    rest = after.slice(close + "[[/suggestion]]".length);
  }
  if (rest) out.push({ kind: "fact", text: rest });
  return out.map((s) => ({ ...s, text: s.text.replace(/\[\[\/?suggestion\]\]/g, "").trim() })).filter((s) => s.text.length > 0);
}

export type Inline = { t: "text" | "bold" | "code"; v: string };
export type Block =
  | { t: "p"; inline: Inline[] }
  | { t: "h"; inline: Inline[] }
  | { t: "ul" | "ol"; items: Inline[][] }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] }
  | { t: "code"; v: string };

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: "text", v: s.slice(last, m.index) });
    out.push(m[0].startsWith("**") ? { t: "bold", v: m[0].slice(2, -2) } : { t: "code", v: m[0].slice(1, -1) });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: "text", v: s.slice(last) });
  // Links are not followed: show the words, not the address.
  return out.map((i) => (i.t === "text" ? { ...i, v: i.v.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") } : i));
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** A small subset of Markdown: paragraphs, headings, lists, tables, code blocks, bold and inline code. */
export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.trim().startsWith("```")) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) body.push(lines[i++]);
      i++;
      out.push({ t: "code", v: body.join("\n") });
    } else if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
      const head = cells(line).map(parseInline);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]).map(parseInline));
      out.push({ t: "table", head, rows });
    } else if (/^\s*#{1,4}\s+/.test(line)) {
      out.push({ t: "h", inline: parseInline(line.replace(/^\s*#{1,4}\s+/, "")) });
      i++;
    } else if (/^\s*[-*•]\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(parseInline(lines[i++].replace(/^\s*[-*•]\s+/, "")));
      out.push({ t: "ul", items });
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(parseInline(lines[i++].replace(/^\s*\d+[.)]\s+/, "")));
      out.push({ t: "ol", items });
    } else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(#{1,4}\s|[-*•]\s|\d+[.)]\s|```|\|)/.test(lines[i])) para.push(lines[i++]);
      if (!para.length) { para.push(lines[i++]); }
      out.push({ t: "p", inline: parseInline(para.join(" ")) });
    }
  }
  return out;
}
