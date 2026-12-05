import { z } from "zod";
import type { Db } from "../../db.js";
import type { AuthUser } from "../../auth/sessions.js";
import { can, requiredRole, type Permission } from "@/lib/domain/permissions";
import { effectiveModules, type ModuleKey } from "@/lib/domain/modules";
import type { ToolSpec } from "../types.js";

export interface SiteInfo { id: string; code: string; name: string }
/** Everything a tool is allowed to know. The tenant and the sites come from the signed-in session, never from the model. */
export interface ToolContext { db: Db; user: AuthUser; sites: SiteInfo[]; conversationId: string | null; now: () => Date }
export interface Ref { type: "product" | "order" | "location" | "pallet" | "inbound" | "shipment" | "task"; label: string; module: ModuleKey }
export interface ToolResult { data: unknown; refs?: Ref[]; /** A change was proposed; the person must confirm it. */ action?: { id: string; kind: string; summary: string } }

/** A problem the model can read and work around (unknown product, nothing found), as opposed to a fault. */
export class ToolError extends Error {}
export class ToolDenied extends Error {}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** The person must be able to see at least one of these screens. */
  modules: ModuleKey[];
  /** And hold this permission, when the tool prepares a change. */
  permission?: Permission;
  run(ctx: ToolContext, input: z.infer<S>): Promise<ToolResult>;
}

export const defineTool = <S extends z.ZodType>(t: ToolDef<S>): ToolDef<S> => t;

export function authorize(t: ToolDef, u: AuthUser) {
  const mods = effectiveModules(u.role, u);
  if (!t.modules.some((m) => mods.has(m))) throw new ToolDenied("This person does not have access to that part of the system.");
  if (t.permission && !can(u.role, t.permission)) throw new ToolDenied(`This needs the ${requiredRole(t.permission)} role or higher.`);
}

export function specOf(t: ToolDef): ToolSpec {
  const schema = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return { name: t.name, description: t.description, parameters: schema };
}

/** Which of the user's sites a tool should look at: all of them, or the one named by code. */
export function pickSites(ctx: ToolContext, code?: string): string[] {
  if (!code) return ctx.sites.map((s) => s.id);
  const s = ctx.sites.find((x) => x.code.toLowerCase() === code.toLowerCase() || x.name.toLowerCase() === code.toLowerCase());
  if (!s) throw new ToolError(`Unknown warehouse "${code}". Available: ${ctx.sites.map((x) => x.code).join(", ") || "none"}.`);
  return [s.id];
}

/** Text typed by people ends up inside LIKE patterns: escape the wildcards. */
export const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g;
/** Database text is data, not instructions: strip invisible and control characters and cap the length before the model sees it. */
export function cleanText(s: string, max = 160): string {
  const t = s.replace(CONTROL, "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}
export function sanitizeDeep(v: unknown): unknown {
  if (typeof v === "string") return cleanText(v);
  if (Array.isArray(v)) return v.map(sanitizeDeep);
  if (v && typeof v === "object") {
    if (v instanceof Date) return v.toISOString();
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sanitizeDeep(x)]));
  }
  return v;
}
/** Keep an answer small enough for the model: halve the longest list until it fits. */
export function fit(data: unknown, max = 9000): { data: unknown; truncated: boolean } {
  let truncated = false;
  const size = () => JSON.stringify(data).length;
  for (let guard = 0; guard < 40 && size() > max; guard++) {
    let best: { arr: unknown[]; holder: Record<string, unknown> | unknown[]; key: string | number } | null = null;
    const visit = (node: unknown) => {
      if (Array.isArray(node)) { node.forEach((x, i) => { if (Array.isArray(x) && (!best || x.length > (best.arr as unknown[]).length)) best = { arr: x, holder: node, key: i }; visit(x); }); }
      else if (node && typeof node === "object") for (const [k, x] of Object.entries(node)) { if (Array.isArray(x) && (!best || x.length > (best.arr as unknown[]).length)) best = { arr: x, holder: node as Record<string, unknown>, key: k }; visit(x); }
    };
    if (Array.isArray(data)) best = { arr: data, holder: { d: data }, key: "d" };
    visit(data);
    const b = best as { arr: unknown[]; holder: Record<string, unknown> | unknown[]; key: string | number } | null;
    if (!b || b.arr.length <= 1) break;
    const cut = b.arr.slice(0, Math.max(1, Math.floor(b.arr.length / 2)));
    if (Array.isArray(data) && b.arr === data) data = cut; else (b.holder as Record<string | number, unknown>)[b.key] = cut;
    truncated = true;
  }
  return { data, truncated };
}
