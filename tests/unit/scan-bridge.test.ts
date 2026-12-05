import { describe, expect, it } from "vitest";
import { cleanNativeScan } from "@/lib/scan-bridge";
describe("native scans", () => {
  it("keeps readable text, drops control characters, keeps the GS1 separator", () => {
    expect(cleanNativeScan(" ATL-A-01\u0002\r\n")).toBe("ATL-A-01");
    expect(cleanNativeScan("0109506000134352\u001d10LOT")).toBe("0109506000134352\u001d10LOT");
  });
  it("refuses empty, huge and non-text input", () => {
    for (const bad of ["", "   ", "x".repeat(301), null, undefined, 42, {}]) expect(cleanNativeScan(bad)).toBeNull();
  });
});
