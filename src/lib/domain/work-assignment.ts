import type { Employee, PickTask, Product } from "@/types";

/** Minutes a picker is expected to need for a task: walking and handling per line, plus the units at their own rate. */
const PER_LINE_MIN = 1.5;
const FALLBACK_UPH = 90;
const SHIFT_MINUTES = 480;
const PRIORITY = { urgent: 3, high: 2, normal: 1, low: 0 } as const;

export const workMinutes = (t: PickTask, e?: Pick<Employee, "unitsPerHour">): number => {
  const units = t.lines.reduce((n, l) => n + Math.max(0, l.quantity - l.picked), 0);
  const uph = e?.unitsPerHour && e.unitsPerHour > 0 ? e.unitsPerHour : FALLBACK_UPH;
  return Math.round((units / uph) * 60 + t.lines.length * PER_LINE_MIN);
};

/** Certificates a task cannot be done without: dangerous goods need hazmat awareness, chilled goods need cold-chain training. */
export function requiredSkills(t: PickTask, products: Pick<Product, "sku" | "storage">[]): string[] {
  const storage = new Set(t.lines.map((l) => products.find((p) => p.sku === l.sku)?.storage));
  const out: string[] = [];
  if (storage.has("hazmat")) out.push("Hazmat Awareness");
  if (storage.has("chilled")) out.push("Cold Chain");
  return out;
}

const hasSkills = (e: Pick<Employee, "certifications">, need: string[]) => need.every((s) => e.certifications.includes(s));
const workingNow = (e: Employee) => e.status === "on_shift" || e.status === "on_break";
const open = (t: PickTask) => t.status !== "completed";

export interface Assignment { taskId: string; employeeId: string; reason: string; minutes: number; inZone: boolean; skills: string[] }
export interface Unassigned { taskId: string; reason: string; code: "nobody" | "skills" | "full"; skills: string[] }

/**
 * Plans who should take each unassigned task. Hard rules: the person is working, is a picker, holds the certificates the goods need,
 * and the shift has room. Then the lowest score wins: minutes of work already queued, plus a penalty for leaving their zone,
 * plus (for urgent work) a penalty for a weaker accuracy record. Tasks that nobody may take are reported, never forced.
 */
export function planAssignments(tasks: PickTask[], employees: Employee[], products: Pick<Product, "sku" | "storage">[]): { plan: Assignment[]; unassigned: Unassigned[] } {
  const pickers = employees.filter((e) => e.role === "Picker" && workingNow(e));
  const load = new Map(pickers.map((e) => [e.id, tasks.filter((t) => t.assigneeId === e.id && open(t)).reduce((n, t) => n + workMinutes(t, e), 0)]));
  const plan: Assignment[] = [], unassigned: Unassigned[] = [];
  const todo = tasks.filter((t) => !t.assigneeId && open(t)).sort((a, b) => PRIORITY[b.priority] - PRIORITY[a.priority] || a.dueAt.localeCompare(b.dueAt));
  for (const t of todo) {
    const need = requiredSkills(t, products);
    const able = pickers.filter((e) => hasSkills(e, need));
    if (!pickers.length) { unassigned.push({ taskId: t.id, reason: "Nobody is on shift", code: "nobody", skills: [] }); continue; }
    if (!able.length) { unassigned.push({ taskId: t.id, reason: `Nobody on shift has ${need.join(" and ")}`, code: "skills", skills: need }); continue; }
    const fits = able.filter((e) => (load.get(e.id) ?? 0) + workMinutes(t, e) <= SHIFT_MINUTES);
    if (!fits.length) { unassigned.push({ taskId: t.id, reason: "Everyone qualified is fully booked", code: "full", skills: [] }); continue; }
    const score = (e: Employee) => (load.get(e.id) ?? 0) + (e.zone === t.zone ? 0 : 20) + (e.status === "on_break" ? 10 : 0) + (t.priority === "urgent" ? (100 - e.accuracy) * 0.5 : (100 - e.accuracy) * 0.1);
    const best = [...fits].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))[0];
    const minutes = workMinutes(t, best);
    load.set(best.id, (load.get(best.id) ?? 0) + minutes);
    plan.push({ taskId: t.id, employeeId: best.id, minutes, inZone: best.zone === t.zone, skills: need, reason: [best.zone === t.zone ? `Works ${t.zone}` : "Lightest load", need.length ? `has ${need.join(", ")}` : ""].filter(Boolean).join(" · ") });
  }
  return { plan, unassigned };
}

export type Why = "mine" | "zone" | "open";
/**
 * The order a person should see work in: what is already theirs (started first), then open work in their zone they are allowed
 * to do, then other open work they are allowed to do. Tasks they lack a certificate for, or that belong to someone else, are left out.
 */
export function rankTasksFor(e: Pick<Employee, "id" | "zone" | "certifications"> | undefined, tasks: PickTask[], products: Pick<Product, "sku" | "storage">[]): { task: PickTask; why: Why }[] {
  const byPrio = (a: PickTask, b: PickTask) => PRIORITY[b.priority] - PRIORITY[a.priority] || a.dueAt.localeCompare(b.dueAt);
  const live = tasks.filter(open);
  // Someone who is not on the staff list (a supervisor, an admin) sees every open task.
  if (!e) return [...live].sort(byPrio).map((task) => ({ task, why: "open" as const }));
  const mine = live.filter((t) => t.assigneeId === e.id).sort((a, b) => Number(b.status === "in_progress") - Number(a.status === "in_progress") || byPrio(a, b));
  const free = live.filter((t) => !t.assigneeId && hasSkills(e, requiredSkills(t, products)));
  const zone = free.filter((t) => t.zone === e.zone).sort(byPrio), rest = free.filter((t) => t.zone !== e.zone).sort(byPrio);
  return [...mine.map((task) => ({ task, why: "mine" as const })), ...zone.map((task) => ({ task, why: "zone" as const })), ...rest.map((task) => ({ task, why: "open" as const }))];
}
