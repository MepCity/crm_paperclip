import { expect, it } from "vitest";
import { digitsFrom, exactOf, exactOver, exactRound, exactSum } from "./exact-fractions";
import { summaryAmount } from "./summary-groups";

it("adds up and averages a list as exact fractions do", () => {
  expect(summaryAmount([0.01, 0.06], "avg")).toBe(0.04);
  expect(summaryAmount([], "sum")).toBe(0);
  expect(summaryAmount([], "avg")).toBeNull();
  const { digits, amount } = digitsFrom(20261231);
  for (let turn = 0; turn < 3_000; turn++) {
    const amounts = Array.from({ length: 1 + digits(6) }, () => amount(digits(2) ? 2 : 7));
    const sum = exactSum(amounts);
    expect(summaryAmount(amounts, "sum")).toBe(exactRound(sum, 2));
    expect(summaryAmount(amounts, "avg")).toBe(
      exactRound(exactOver(sum, exactOf(amounts.length)), 2),
    );
  }
});
