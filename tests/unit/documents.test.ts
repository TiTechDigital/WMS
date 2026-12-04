import { describe, expect, it } from "vitest";
import { MAX_DOC_BYTES, formatBytes, safeFileName, validateDocument } from "@/lib/domain/documents";

const f = (name: string, size = 100, type = "application/pdf") => ({ name, size, type });
describe("document validation", () => {
  it("accepts allowed types within the size limit", () => {
    expect(validateDocument(f("a.pdf"))).toBeNull();
    expect(validateDocument(f("a.JPG", 5, "image/jpeg"))).toBeNull();
    expect(validateDocument(f("a.csv", 5, "text/csv"))).toBeNull();
    expect(validateDocument(f("a.pdf", MAX_DOC_BYTES))).toBeNull();
  });
  it("rejects empty, oversize, wrong type and mismatched extension", () => {
    expect(validateDocument(f("a.pdf", 0))).toMatch(/empty/);
    expect(validateDocument(f("a.pdf", MAX_DOC_BYTES + 1))).toMatch(/larger/);
    expect(validateDocument(f("a.exe", 5, "application/x-msdownload"))).toMatch(/Only/);
    expect(validateDocument(f("malware.exe", 5, "application/pdf"))).toMatch(/Only/); // MIME lies, extension does not match
    expect(validateDocument(f("a.pdf", 5, "text/html"))).toMatch(/Only/);
    expect(validateDocument(f(" ", 5))).toMatch(/no name/);
  });
  it("cleans names and formats sizes", () => {
    expect(safeFileName("C:\\x\\..\\evil<>.pdf")).toBe("evil.pdf");
    expect(safeFileName("/etc/passwd")).toBe("passwd");
    expect(safeFileName("???")).toBe("document");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(3 * 1048576)).toBe("3.0 MB");
  });
});
