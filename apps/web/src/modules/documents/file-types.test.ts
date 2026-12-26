import { expect, it } from "vitest";
import { ACCEPTED_FILES, fileCategory, previewKind, uploadProblem } from "./file-types";

it("allows a legacy workbook in Documents and classifies it as a spreadsheet", () => {
  expect(ACCEPTED_FILES.split(",")).toContain(".xls");
  expect(uploadProblem({ name: "workbook.XLS", size: 2048 })).toBeNull();
  expect(fileCategory({ kind: "file", name: "workbook.XLS" })).toBe("spreadsheets");
  expect(previewKind("workbook.XLS")).toBeNull();
});
