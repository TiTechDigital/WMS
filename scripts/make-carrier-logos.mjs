// Writes public/carriers/<id>.svg for every carrier in the catalog. Where the Simple Icons set has the brand, its mark is used (CC0 icon data);
// every other carrier gets a clean initials tile in the carrier's colour. To use an official logo instead, drop a file with the carrier's id into public/carriers/.
// Usage: node scripts/make-carrier-logos.mjs /path/to/node_modules/simple-icons
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
const si = process.argv[2];
const src = readFileSync(new URL("../src/lib/domain/carrier-catalog.ts", import.meta.url), "utf8");
const rows = [...src.matchAll(/^\s*c\("([^"]+)", "([^"]+)", "[^"]*", "(#[0-9A-Fa-f]{6})", (?:"[^"]*"|null)(?:, (?:"[a-z]+"|null))?(?:, (?:"([a-z]+)"|null))?(?:, \{[^}]*\})?\)/gm)].map((m) => ({ id: m[1], name: m[2], color: m[3], icon: m[4] }));
const light = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150; };
const initials = (name) => { const w = name.replace(/[()+/]/g, " ").split(/\s+/).filter(Boolean); if (/^[A-Z]{2,4}$/.test(w[0])) return w[0]; return (w.length > 1 ? w[0][0] + w[1][0] : w[0].length > 4 ? w[0].slice(0, 2) : w[0].slice(0, 3)).toUpperCase(); };
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const outDir = new URL("../public/carriers/", import.meta.url).pathname;
const kept = new Set(readdirSync(outDir).filter((f) => f.endsWith(".svg") && readFileSync(join(outDir, f), "utf8").includes("data-official")));
let marks = 0, tiles = 0;
for (const r of rows) {
  const file = join(outDir, `${r.id}.svg`);
  if (kept.has(`${r.id}.svg`)) continue;
  const icon = r.icon && si && existsSync(join(si, "icons", `${r.icon}.svg`)) ? readFileSync(join(si, "icons", `${r.icon}.svg`), "utf8") : null;
  if (icon) {
    const path = icon.match(/<path d="([^"]+)"/)?.[1];
    // A white rounded tile with the brand mark in its colour, so every logo is the same shape and readable on light and dark pages.
    writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="${esc(r.name)}"><rect width="64" height="64" rx="12" fill="#fff" stroke="#e2e8f0"/><g transform="translate(8 8) scale(2)" fill="${light(r.color) && r.color.toLowerCase() === "#ffcc00" ? "#D40511" : r.color}"><path d="${path}"/></g></svg>\n`);
    marks++;
  } else {
    writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="${esc(r.name)}"><rect width="64" height="64" rx="12" fill="${r.color}"/><text x="32" y="40" font-family="Arial,Helvetica,sans-serif" font-size="${initials(r.name).length > 2 ? 20 : 24}" font-weight="700" text-anchor="middle" fill="${light(r.color) ? "#1f2937" : "#fff"}">${esc(initials(r.name))}</text></svg>\n`);
    tiles++;
  }
}
console.log(`catalog ${rows.length}, brand marks ${marks}, initials tiles ${tiles}`);
