/**
 * Reads every route handler of the app and writes, for each, the permission it checks and the shape of its query and body (from the zod schema the handler itself parses),
 * to src/mcp/tools-schemas.json. The connector's generated tools use it so their input definitions cannot drift from what the handlers accept.
 * Run: npx tsx scripts/mcp-extract.ts   (dev time only; the JSON is committed)
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(root + "routes").filter((f) => f.endsWith(".ts")).sort();

// schemas other route files export (an address, a list of items...), available by name to every file
const shared: Record<string, unknown> = {};
const extra = readdirSync(root + "services").filter((f) => f.endsWith(".ts")).map((f) => "services/" + f);
for (const f of [...files.map((f) => "routes/" + f), ...extra]) {
  const mod = await import(pathToFileURL(root + f).href).catch(() => ({}));
  for (const [k, v] of Object.entries(mod)) if (v instanceof z.ZodType || Array.isArray(v) || typeof v === "number" || typeof v === "string") shared[k] = v;
}

type Shape = { properties: Record<string, unknown>; required: string[] } | null;
const toShape = (schema: unknown): Shape => {
  try {
    const j = z.toJSONSchema(schema as z.ZodType, { unrepresentable: "any", io: "input" }) as Record<string, unknown>;
    delete j.$schema;
    const merged: Record<string, unknown> = {};
    let required: string[] = Array.isArray(j.required) ? (j.required as string[]) : [];
    const branches = (j.oneOf ?? j.anyOf) as Record<string, unknown>[] | undefined;
    if (j.properties) Object.assign(merged, j.properties);
    else if (branches) { for (const b of branches) Object.assign(merged, (b.properties as object) ?? {}); required = []; }
    else return null;
    return { properties: merged, required };
  } catch (e) { if (process.env.DEBUG_EXTRACT) console.error('toShape', String(e).slice(0,200)); return null; }
};

const out: Record<string, { perm?: string; query?: Shape; body?: Shape; bodyUnparsed?: boolean }> = {};
let withBody = 0, parsedBody = 0;
for (const f of files) {
  const src = readFileSync(root + "routes/" + f, "utf8");
  // top-level zod constants, evaluated in order
  const scope: Record<string, unknown> = { z, ...shared };
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:export )?const (\w+) = (.*)$/.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !/^(const|export|async|function|import|type|interface|\/\*\*|\/\/|let|class|$)/.test(lines[j])) j++;
    const expr = (m[2] + "\n" + lines.slice(i + 1, j).join("\n")).trim().replace(/;$/, "");
    try { scope[m[1]] = new Function(...Object.keys(scope), `return (${expr});`)(...Object.values(scope)); } catch { /* depends on something not available: handlers using it fall back to a free object */ }
  }
  // routes and their text
  const decl = [...src.matchAll(/\n\s*(?:app|scope)\.(get|post|put|patch|delete)\(\s*["`]([^"`]+)["`]/g)];
  for (let k = 0; k < decl.length; k++) {
    const seg = src.slice(decl[k].index!, k + 1 < decl.length ? decl[k + 1].index! : src.length);
    const key = `${decl[k][1].toUpperCase()} ${decl[k][2]}`;
    const entry: (typeof out)[string] = {};
    const perm = /requirePermission\(req,\s*"([\w.]+)"/.exec(seg)?.[1] ?? /\bact\(\s*"([\w.]+)"/.exec(seg)?.[1];
    if (perm) entry.perm = perm;
    const grab = (what: "body" | "query") => {
      const at = seg.indexOf(`.parse(req.${what})`);
      if (at < 0) return undefined;
      const pre = seg.slice(0, at);
      const starts = [...pre.matchAll(/(?:const|let)\s+(?:\{[^;=]*?\}|\w+)\s*=\s*/g)];
      const last = starts[starts.length - 1];
      if (!last) return undefined;
      let expr = pre.slice(last.index! + last[0].length).replace(/\/\/[^\n]*/g, "").trim();
      if (/^\w+$/.test(expr)) return scope[expr] ? toShape(scope[expr]) : null;
      try { return toShape(new Function(...Object.keys(scope), `return (${expr});`)(...Object.values(scope))); } catch (e) { if (process.env.DEBUG_EXTRACT) console.error("eval", key, String(e).slice(0, 160)); return null; }
    };
    const body = grab("body"), query = grab("query");
    if (/req\.body/.test(seg)) { withBody++; if (body) parsedBody++; else entry.bodyUnparsed = true; }
    if (body) entry.body = body;
    if (query) entry.query = query;
    out[key] = entry;
  }
}
writeFileSync(root + "mcp/tools-schemas.json", JSON.stringify(out, null, 1) + "\n");
console.log(`${Object.keys(out).length} routes; bodies read: ${parsedBody}/${withBody}`);
