import { describe, expect, it } from "vitest";
import { criteriaFromPattern, patternWithoutRow, patternWithRow } from "./pattern";

const rows = ["A", "B", "C"].map((field) => ({
  field,
  comparator: "equal" as const,
  value: field,
}));
const [a, b, c] = rows;

describe("condition patterns", () => {
  it("reads brackets and Turkish or English spacing into a tree", () => {
    expect(criteriaFromPattern({ rows, pattern: "(1 AND 2)or 3" })).toEqual({
      groupOperator: "or",
      group: [{ groupOperator: "and", group: [a, b] }, c],
    });
    expect(criteriaFromPattern({ rows, pattern: "1 or 2 or 3" })).toEqual({
      groupOperator: "or",
      group: [a, b, c],
    });
  });

  it.each([
    ["1 and 2 or 3", "mixed"],
    ["1 and 2", "unused_row"],
    ["1 and 2 and 4", "unknown_row"],
    ["(1 and 2 and 3", "syntax"],
    ["1 2 3", "syntax"],
    ["1 and 2 and 3)", "syntax"],
    ["", "syntax"],
  ])("refuses %s", (pattern, reason) => {
    expect(() => criteriaFromPattern({ rows, pattern })).toThrow(
      expect.objectContaining({ reason }),
    );
  });

  it("keeps the pattern in step with added and removed rows", () => {
    expect(patternWithRow("", 1)).toBe("1");
    expect(patternWithRow("1 or 2", 3)).toBe("1 or 2 or 3");
    expect(patternWithRow("(1 and 2) or 3", 4)).toBe("((1 and 2) or 3) and 4");
    expect(patternWithoutRow("1 or 2 or 3", 2)).toBe("1 or 2");
    expect(patternWithoutRow("(1 and 2) or 3", 2)).toBe("1 and 2");
  });
});
