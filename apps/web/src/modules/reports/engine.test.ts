import { addUp } from "@crm/core/forecasts/model";
import {
  digitsFrom,
  exactOf,
  exactOver,
  exactRound,
  exactSum,
} from "@crm/core/records/exact-fractions";
import { expect, it } from "vitest";
import { rounded } from "./chart";
import { aggregate } from "./engine";

it("adds up and averages large amounts without the dust of binary numbers", () => {
  const { digits } = digitsFrom(20261233);
  for (let turn = 0; turn < 500; turn++) {
    const amounts = Array.from(
      { length: 200 + digits(200) },
      () => digits(10 ** 9) * 1000 + digits(100) / 100,
    );
    const sum = exactSum(amounts);
    expect(aggregate(amounts, "sum")).toBe(exactRound(sum, 2));
    expect(aggregate(amounts, "average")).toBe(
      exactRound(exactOver(sum, exactOf(amounts.length)), 10),
    );
    expect(addUp(amounts)).toBe(exactRound(sum, 2));
    expect(rounded(amounts)).toBe(exactRound(sum, 2));
  }
});
