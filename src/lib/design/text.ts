/** Shared by the picture and the printer, so both break and shrink text the same way. */
/** Line pitch as a multiple of the text size. */
export const LINE = 1.15;

/** Average character width as a share of the font size; good enough to wrap lines the same way on screen and on paper. */
export function charWidth(font: string | undefined, bold: boolean | undefined): number {
  const base = font === "mono" ? 0.6 : font === "serif" ? 0.47 : 0.5;
  return base * (bold ? 1.07 : 1);
}
export function wrapText(text: string, maxW: number, size: number, font?: string, bold?: boolean, wrap = true): string[] {
  const cw = size * charWidth(font, bold);
  const max = Math.max(1, Math.floor(maxW / cw));
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!wrap) { out.push(para); continue; }
    let line = "";
    for (const word of para.split(/ +/)) {
      if (!line) line = word;
      else if ((line + " " + word).length <= max) line += " " + word;
      else { out.push(line); line = word; }
      while (line.length > max) { out.push(line.slice(0, max)); line = line.slice(max); }
    }
    out.push(line);
  }
  return out;
}


/** Single-line text that would run past its box is made smaller until it fits (never below 40% of its size), instead of being cut off. */
export function fitSize(text: string, boxW: number, size: number, font?: string, bold?: boolean): number {
  const need = text.length * size * charWidth(font, bold);
  const room = Math.max(1, boxW - 0.6);
  return need <= room ? size : Math.max(size * 0.4, Math.round(((size * room) / need) * 100) / 100);
}
