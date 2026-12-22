import { describe, expect, it } from "vitest";
import {
  type CriteriaPatternError,
  type CriteriaRow,
  criteriaFromPattern,
  criteriaPattern,
  criteriaRows,
  patternWithoutRow,
  patternWithRow,
} from "./criteria-pattern";

const rows = ["A", "B", "C"].map(
  (field): CriteriaRow => ({ field, comparator: "equal", value: field }),
);

describe("criteria patterns", () => {
  it.each([
    ["1 and 2 and 3", "(1 and 2 and 3)"],
    ["(1 AND 2) or 3", "((1 and 2) or 3)"],
    ["1 or (2 and 3)", "(1 or (2 and 3))"],
    // No precedence: read from left to right.
    ["1 or 2 and 3", "((1 or 2) and 3)"],
  ])("reads %s as %s", (pattern, expected) => {
    const tree = criteriaFromPattern(rows, pattern);
    expect(criteriaPattern(tree)).toBe(expected);
    expect(criteriaRows(tree)).toEqual(rows);
    expect(criteriaFromPattern(criteriaRows(tree), criteriaPattern(tree))).toEqual(tree);
  });
  it.each([
    ["", "syntax"],
    ["()", "syntax"],
    ["(1 and 2 and 3", "syntax"],
    ["1 and 2 and 3)", "syntax"],
    ["1 and and 2", "syntax"],
    ["1 xor 2 and 3", "syntax"],
    ["1 and 2 and 4", "unknown_row"],
    ["1 and 2", "unused_row"],
  ])("refuses %j", (pattern, reason) => {
    let thrown: unknown;
    try {
      criteriaFromPattern(rows, pattern);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as CriteriaPatternError).reason).toBe(reason);
  });
  it("follows added and removed rows", () => {
    expect(patternWithRow("", 1)).toBe("1");
    expect(patternWithRow("1", 2)).toBe("(1 and 2)");
    expect(patternWithRow("(1 or 2)", 3)).toBe("(1 or 2 or 3)");
    expect(patternWithRow("((1 and 2) or 3)", 4)).toBe("(((1 and 2) or 3) and 4)");
    expect(patternWithoutRow("((1 and 2) or 3)", 3, 1)).toBe("(1 or 2)");
    expect(patternWithoutRow("(1 or 2)", 2, 2)).toBe("1");
    expect(patternWithoutRow("1", 1, 1)).toBe("");
  });
  it("has no pattern without criteria", () => {
    expect(criteriaPattern(null)).toBe("");
    expect(criteriaRows(null)).toEqual([]);
  });
});
