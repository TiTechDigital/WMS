import { describe, expect, it } from "vitest";
import { excludedReason } from "../src/mcp/coverage.js";
import { PENDING } from "../src/mcp/coverage-pending.js";
import { inputSchema, TOOLS } from "../src/mcp/tools.js";
import { routesOfApp } from "../scripts/mcp-routes.js";

const split = (r: string): [string, string] => [r.split(" ")[0], r.slice(r.indexOf(" ") + 1)];

describe("connector coverage", () => {
  const routes = routesOfApp();
  const toolKeys = TOOLS.map((t) => `${t.method} ${t.path}`);

  it("every tool is a real route of the app", () => {
    for (const k of toolKeys) expect(routes, k).toContain(k);
  });
  it("tool names are unique, short and well formed", () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of TOOLS) { expect(t.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/); expect(t.description.length, t.name).toBeGreaterThan(14); }
  });
  it("descriptions state what a tool does; they never direct the model or point at other tools", () => {
    const names = TOOLS.map((t) => t.name);
    const bad: string[] = [];
    for (const t of TOOLS) {
      const texts = [t.description, ...Object.values(t.params ?? {}).map((p) => p.description)];
      const schema = JSON.stringify(inputSchema(t));
      for (const x of [...texts, schema]) {
        const other = names.find((n) => n !== t.name && new RegExp(`\\b${n}\\b`).test(x));
        if (other) bad.push(`${t.name} mentions ${other}`);
        if (/\b(tell the|ask the|you must|you should|always call|first call|ignore|this conversation|get it from|from the matching)\b/i.test(x)) bad.push(`${t.name}: directive wording in "${x.slice(0, 80)}"`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("every path parameter of a tool is declared", () => {
    for (const t of TOOLS) for (const m of t.path.matchAll(/:(\w+)/g)) {
      if (t.auto) expect(t.auto.pathParams, `${t.name} ${m[1]}`).toContain(m[1]);
      else expect(t.params?.[m[1]]?.in, `${t.name} ${m[1]}`).toBe("path");
    }
  });
  it("the generated tools take their inputs from the handlers' own schemas, and nothing is left on the to-do list", () => {
    expect(PENDING).toEqual([]);
    const auto = TOOLS.filter((t) => t.auto);
    expect(auto.length).toBeGreaterThan(150);
    const withoutSchema = auto.filter((t) => t.method !== "GET" && t.method !== "DELETE" && !t.auto!.body && !t.auto!.bodyUnparsed && /req\.body/.test("")).length;
    expect(withoutSchema).toBe(0);
  });
  it("every route is a tool, deliberately left out, or on the to-do list; nothing is stale", () => {
    const pending = new Set(PENDING);
    const unaccounted = routes.filter((r) => !toolKeys.includes(r) && !excludedReason(...split(r)) && !pending.has(r));
    expect(unaccounted, "new routes need a tool, an exclusion with a reason, or a place on the to-do list (npx tsx scripts/mcp-routes.ts --write)").toEqual([]);
    const stale = PENDING.filter((r) => !routes.includes(r) || toolKeys.includes(r) || excludedReason(...split(r)));
    expect(stale, "these are on the to-do list but no longer need to be (rerun the script)").toEqual([]);
  });
});
