import { expect, it } from "vitest";
import { type RollupFormat, rollupValue } from "./rollup";

const times = { now: "2026-12-29T00:00:00.000Z", today: "2026-12-29" };
const value = (
  name: RollupFormat["function"],
  amounts: readonly number[],
  { rate, parent = 1 }: { rate?: number; parent?: number } = {},
  decimalPlaces = 2,
) =>
  rollupValue(
    {
      ...{ dataType: "currency", decimalPlaces },
      rollup: { module: "Deals", field: "Account_Name", function: name, aggregate: "Amount" },
    },
    amounts.map((Amount) => ({ Amount, ...(rate && { Exchange_Rate: rate }) })),
    { Exchange_Rate: parent },
    times,
  );

it("adds and averages amounts as decimals, rounded as documents are", () => {
  expect(value("average", [0.01, 0.06])).toBe(0.04);
  expect(value("average", [-0.01, -0.06])).toBe(-0.04);
  expect(value("sum", [-1.005])).toBe(-1.01);
  expect(value("minimum", [1.005, -1.005])).toBe(-1.01);
  expect(value("maximum", [1.005, 0])).toBe(1.01);
  expect(value("sum", [0.1, 0.2, 1e-9], {}, 9)).toBe(0.300000001);
  expect(value("sum", [900_000_000_000.55, 0.05, 1e14, 0.123456789], {}, 2)).toBe(
    100_900_000_000_000.72,
  );
  expect(value("sum", [])).toBe(0);
  expect(value("average", [])).toBeNull();
});

it("takes the rates of the records into account once", () => {
  expect(value("sum", [0.35], { rate: 0.1 })).toBe(0.04);
  expect(value("sum", [1.005], { parent: 0.5 })).toBe(2.01);
  expect(value("average", [1, 2], { parent: 3 })).toBe(0.5);
});
