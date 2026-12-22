import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { cleanDocumentName, freeDocumentName, renamedFile } from "./names";

describe("document names", () => {
  it("keeps ordinary names, Turkish letters included, in one composed form", () => {
    expect(cleanDocumentName("  Şantiye Çizimi (İğdır).pdf ")).toBe("Şantiye Çizimi (İğdır).pdf");
    expect(cleanDocumentName("S\u0327antiye.pdf")).toBe("\u015eantiye.pdf");
  });

  it.each([
    "",
    "   ",
    ".",
    "..",
    "../secret.pdf",
    "a\\b.pdf",
    "a\r\nSet-Cookie: x.pdf",
    "a\u0000.pdf",
    "invoice\u202efdp.exe",
    "x".repeat(256),
  ])("refuses %j", (name) => {
    expect(() => cleanDocumentName(name)).toThrow(ValidationError);
  });

  it("numbers a taken name before the extension", () => {
    const taken = new Set(["report.pdf", "report (1).pdf"]);
    expect(freeDocumentName("Report.pdf", taken)).toBe("Report (2).pdf");
    expect(freeDocumentName("Other.pdf", taken)).toBe("Other.pdf");
    const long = `${"a".repeat(251)}.pdf`;
    expect(freeDocumentName(long, new Set([long]))).toHaveLength(255);
  });

  it("does not let a rename change the file type", () => {
    expect(renamedFile("a.pdf", "b.pdf")).toBe("b.pdf");
    expect(renamedFile("a.pdf", "b")).toBe("b.pdf");
    expect(renamedFile("a.pdf", "Rev. 2 final")).toBe("Rev. 2 final.pdf");
    expect(() => renamedFile("a.pdf", "b.html")).toThrow(ValidationError);
  });
});
