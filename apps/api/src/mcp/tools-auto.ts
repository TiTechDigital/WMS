import type { Permission } from "@/lib/domain/permissions";
import schemas from "./tools-schemas.json" with { type: "json" };
import { AUTO_TOOLS } from "./tools-table.js";
import type { ToolDef } from "./tools.js";

const S = schemas as unknown as Record<string, { perm?: string; query?: NonNullable<ToolDef["auto"]>["query"]; body?: NonNullable<ToolDef["auto"]>["body"]; bodyUnparsed?: boolean }>;

/** The tools generated from the route handlers, except those already written by hand. */
export function autoTools(skip: Set<string>): ToolDef[] {
  const out: ToolDef[] = [];
  for (const [key, [name, title, description]] of Object.entries(AUTO_TOOLS)) {
    if (skip.has(key)) continue;
    const method = key.split(" ")[0] as ToolDef["method"];
    const path = key.slice(key.indexOf(" ") + 1);
    const s = S[key] ?? {};
    out.push({
      name, title, description, method, path, ...(s.perm ? { perm: s.perm as Permission } : {}),
      auto: { pathParams: [...path.matchAll(/:(\w+)/g)].map((m) => m[1]), query: s.query ?? null, body: s.body ?? null, bodyUnparsed: !!s.bodyUnparsed && !s.body },
    });
  }
  return out;
}
