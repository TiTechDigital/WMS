import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";
import { renderStore } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";

const original = CURRENT_USER.role;
afterEach(() => void (CURRENT_USER.role = original));
const pdf = (name = "x.pdf") => new File(["abc"], name, { type: "application/pdf" });

describe("documents", () => {
  it("stores valid files and refuses invalid ones", () => {
    URL.createObjectURL = vi.fn(() => "blob:1");
    URL.revokeObjectURL = vi.fn();
    const { result } = renderStore();
    act(() => { expect(result.current.actions.addDocument(pdf("a/b\\c.pdf"), "POD", "SO-1")).toBeNull(); });
    expect(result.current.documents[0]).toMatchObject({ name: "c.pdf", kind: "POD", ref: "SO-1" });
    act(() => { expect(result.current.actions.addDocument(new File(["x"], "a.exe", { type: "application/pdf" }), "POD", "")).toMatch(/Only PDF/); });
    expect(result.current.documents).toHaveLength(1);
    const id = result.current.documents[0].id;
    act(() => void result.current.actions.deleteDocument(id));
    expect(result.current.documents).toHaveLength(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
  });
  it("deleting needs Supervisor; uploading needs Operator", () => {
    URL.createObjectURL = vi.fn(() => "blob:2");
    CURRENT_USER.role = "Viewer";
    const { result } = renderStore();
    act(() => { expect(result.current.actions.addDocument(pdf(), "POD", "")).toBeUndefined(); });
    CURRENT_USER.role = "Operator";
    act(() => { expect(result.current.actions.addDocument(pdf(), "POD", "")).toBeNull(); });
    act(() => void result.current.actions.deleteDocument(result.current.documents[0].id));
    expect(result.current.documents).toHaveLength(1);
  });
});
