import { describe, expect, it } from "vitest";
import { hotkeyTarget } from "@/lib/handheld-keys";
describe("handheld function keys", () => {
  it("opens the screen each key stands for and goes back with Escape", () => {
    expect(hotkeyTarget("F4", "/handheld")).toBe("/handheld/pick");
    expect(hotkeyTarget("F1", "/handheld/move")).toBe("/handheld");
    expect(hotkeyTarget("Escape", "/handheld/count")).toBe("/handheld");
  });
  it("does nothing when already there or for other keys", () => {
    expect(hotkeyTarget("F4", "/handheld/pick")).toBeNull();
    expect(hotkeyTarget("Escape", "/handheld")).toBeNull();
    expect(hotkeyTarget("a", "/handheld")).toBeNull();
  });
});
