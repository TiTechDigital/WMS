import { describe, expect, it } from "vitest";
import { planAssignments, rankTasksFor, requiredSkills, workMinutes } from "@/lib/domain/work-assignment";
import type { Employee, PickTask } from "@/types";

const emp = (id: string, over: Partial<Employee> = {}) => ({ id, name: id, role: "Picker", status: "on_shift", zone: "Zone A", unitsPerHour: 60, accuracy: 99, certifications: [], ...over }) as unknown as Employee;
const task = (id: string, over: Partial<PickTask> = {}) => ({ id, status: "queued", priority: "normal", zone: "Zone A", dueAt: "2026-06-01T10:00:00Z", lines: [{ sku: "S1", quantity: 60, picked: 0 }], ...over }) as unknown as PickTask;
const prods = [{ sku: "S1", storage: "ambient" as const }, { sku: "HZ", storage: "hazmat" as const }, { sku: "CH", storage: "chilled" as const }];

describe("work assignment", () => {
  it("estimates minutes from units, rate and lines", () => {
    expect(workMinutes(task("t"), emp("a"))).toBe(62); // 60 units at 60/h is 60 min, plus 1.5 for the line
    expect(workMinutes(task("t", { lines: [{ sku: "S1", quantity: 10, picked: 10 }] } as never), emp("a"))).toBe(2);
  });
  it("needs hazmat and cold-chain training for the goods that require it", () => {
    expect(requiredSkills(task("t", { lines: [{ sku: "HZ" }, { sku: "CH" }, { sku: "S1" }] } as never), prods)).toEqual(["Hazmat Awareness", "Cold Chain"]);
  });
  it("prefers the zone, then the lighter load, and keeps balancing as it goes", () => {
    const { plan } = planAssignments([task("t1"), task("t2"), task("t3", { zone: "Zone B" })], [emp("a"), emp("b", { zone: "Zone B" })], prods);
    expect(plan.find((p) => p.taskId === "t3")?.employeeId).toBe("b");
    const forA = plan.filter((p) => p.employeeId === "a").length, forB = plan.filter((p) => p.employeeId === "b").length;
    expect(forA + forB).toBe(3);
    expect(Math.abs(forA - forB)).toBeLessThanOrEqual(1);
  });
  it("never gives dangerous goods to someone without the certificate, and says why", () => {
    const t = task("hz", { lines: [{ sku: "HZ", quantity: 1, picked: 0 }] } as never);
    const none = planAssignments([t], [emp("a")], prods);
    expect(none.plan).toEqual([]);
    expect(none.unassigned[0].reason).toContain("Hazmat Awareness");
    const ok = planAssignments([t], [emp("a"), emp("b", { certifications: ["Hazmat Awareness"], zone: "Zone D" })], prods);
    expect(ok.plan[0]).toMatchObject({ employeeId: "b" });
  });
  it("ignores people who are not working, and stops when a shift is full", () => {
    expect(planAssignments([task("t")], [emp("a", { status: "off_shift" })], prods).unassigned[0].reason).toBe("Nobody is on shift");
    const big = task("big", { lines: [{ sku: "S1", quantity: 600, picked: 0 }] } as never); // 600 min at 60/h
    expect(planAssignments([big], [emp("a")], prods).unassigned[0].reason).toBe("Everyone qualified is fully booked");
  });
  it("counts the work already queued for a person", () => {
    const { plan } = planAssignments([task("held", { assigneeId: "a" } as never), task("new")], [emp("a"), emp("b")], prods);
    expect(plan[0].employeeId).toBe("b");
  });
  it("shows every open task to someone who is not on the staff list", () => {
    expect(rankTasksFor(undefined, [task("a"), task("b", { assigneeId: "x" } as never), task("c", { status: "completed" } as never)], prods).map((r) => r.task.id)).toEqual(["a", "b"]);
  });
  it("ranks a person's own work first, then their zone, then the rest they may do", () => {
    const me = emp("me", { zone: "Zone B", certifications: [] });
    const ts = [task("open-a"), task("open-b", { zone: "Zone B" }), task("mine", { assigneeId: "me" } as never), task("started", { assigneeId: "me", status: "in_progress" } as never), task("other", { assigneeId: "x" } as never), task("hz", { lines: [{ sku: "HZ", quantity: 1, picked: 0 }] } as never)];
    expect(rankTasksFor(me, ts, prods).map((r) => `${r.task.id}:${r.why}`)).toEqual(["started:mine", "mine:mine", "open-b:zone", "open-a:open"]);
  });
});
