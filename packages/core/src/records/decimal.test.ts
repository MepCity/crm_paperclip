import { describe, expect, it } from "vitest";
import {
  AmountSum,
  averageAmount,
  Decimal,
  Fraction,
  quick,
  roundAmount,
  roundAmountUp,
  sumAmounts,
} from "./decimal";
import { digitsFrom, exactOf, exactOver, exactRound, exactSum } from "./exact-fractions";
import { computeLineItemTotals } from "./line-items";
import { priceBookUnitPrice } from "./price-books";

const line = (Quantity: number, List_Price: number, more = {}) => ({
  Product_Name: { module: "Products", id: "1" },
  Quantity,
  List_Price,
  ...more,
});

describe("Decimal", () => {
  it("has none of the surprises of binary numbers", () => {
    expect(Decimal.of(0.1).plus(0.2).round(9)).toBe(0.3);
    expect(Decimal.of(1.1).times(1.1).round(9)).toBe(1.21);
    expect(Decimal.of(0.3).minus(0.1).round(9)).toBe(0.2);
    expect(Decimal.of(4.35).percent(10).round(9)).toBe(0.435);
    expect(Decimal.sum(Array.from({ length: 10 }, () => 0.1)).round(9)).toBe(1);
  });

  it("rounds half away from zero, once", () => {
    expect(roundAmount(1.005, 2)).toBe(1.01);
    expect(roundAmount(-1.005, 2)).toBe(-1.01);
    expect(roundAmount(1.0049999, 2)).toBe(1);
    expect(roundAmount(2.5, 0)).toBe(3);
    expect(roundAmount(1.2345, 3)).toBe(1.235);
    expect(Object.is(roundAmount(-0.004, 2), 0)).toBe(true);
    expect(roundAmount(Number.NaN, 2)).toBeNaN();
  });

  it("reads very small and very large numbers", () => {
    expect(Decimal.of(1.5e-7).times(1e7).round(2)).toBe(1.5);
    expect(Decimal.of(1e21).dividedBy(1e20, 2)).toBe(10);
    expect(Decimal.of(-10).dividedBy(3, 4)).toBe(-3.3333);
    expect(Decimal.of(2).dividedBy(-3, 2)).toBe(-0.67);
    expect(() => Decimal.of(1).dividedBy(0, 2)).toThrow(RangeError);
    expect(Decimal.of(0.7).compare(0.7000000001)).toBe(-1);
    expect(Decimal.of(0.7).compare(0.7)).toBe(0);
  });
});

describe("documents", () => {
  it("round the true product of quantity and price", () => {
    // 1.15 × 8.7 is 10.005, which binary numbers put just below the half.
    expect(computeLineItemTotals([line(1.15, 8.7)]).lines[0]?.Total).toBe(10.01);
    expect(computeLineItemTotals([line(3, 0.335)]).lines[0]?.Total).toBe(1.01);
    // A price a hair below the half stays below it, also when the amount is large.
    expect(computeLineItemTotals([line(1, 1000000.004999999)]).Grand_Total).toBe(1000000);
  });

  it("follow the decimals of the home currency", () => {
    const items = [line(3, 33.3335, { Line_Tax: [{ name: "Vat", percentage: 18 }] })];
    const totals = (decimals: number) => computeLineItemTotals(items, {}, "Lines", { decimals });
    expect(totals(0)).toMatchObject({ Sub_Total: 118, Grand_Total: 118 });
    expect(totals(2)).toMatchObject({ Sub_Total: 118, Grand_Total: 118 });
    expect(totals(3)).toMatchObject({ Sub_Total: 118.001, Grand_Total: 118.001 });
  });

  it("price the slices of a book exactly", () => {
    const terms = {
      Pricing_Model: "Differential",
      Pricing_Details: [
        { From_Range: 1, To_Range: 1, Discount: 0 },
        { From_Range: 2, To_Range: 3, Discount: 10 },
      ],
    };
    // (0.1 + 2 × 0.09) ÷ 3
    expect(priceBookUnitPrice(terms, 0.1, 3)).toBe(0.093333333);
  });
});

it("keeps the exact integer amount across the safe-integer boundary", () => {
  const last = Number.MAX_SAFE_INTEGER;
  expect(Decimal.of(last).minus(1).round(0)).toBe(last - 1);
  expect(Decimal.of(-last).plus(1).round(0)).toBe(-last + 1);
  expect(Decimal.of(1e20).compare(Decimal.of(last))).toBe(1);
});

it("takes the quick way only where it says the same as the exact one", () => {
  // Digits without a pattern, the same in every run.
  let seed = 20261229;
  const digits = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  const amount = () => {
    const value = Number(`${digits(10 ** (1 + digits(8)))}.${digits(10 ** (1 + digits(7)))}`);
    return digits(2) ? value : -value;
  };
  const plain = (value: number | Fraction | null) =>
    value instanceof Fraction ? value.toNumber() : value;
  const sum = new AmountSum();
  let total = Decimal.of(0);
  for (let turn = 0; turn < 5_000; turn++) {
    const [a, b] = [amount(), amount()];
    const exact = Fraction.of(a);
    expect(quick.plus(a, b) ?? plain(exact.plus(b))).toBe(plain(exact.plus(b)));
    expect(quick.times(a, b) ?? plain(exact.times(b))).toBe(plain(exact.times(b)));
    expect(quick.over(a, b) ?? plain(exact.over(b))).toBe(plain(exact.over(b)));
    const places = digits(7);
    expect(roundAmount(a, places)).toBe(Decimal.of(a).round(places));
    sum.add(a);
    total = total.plus(a);
  }
  expect(sum.total().compare(total)).toBe(0);
});

it("goes the quick way with everyday amounts, and says where it cannot", () => {
  expect(quick.plus(0.1, 0.2)).toBe(0.3);
  expect(quick.plus(1_234_567.89, -0.9)).toBe(1_234_566.99);
  expect(quick.times(1.15, 8.7)).toBe(10.005);
  expect(quick.over(10.01, 2)).toBe(5.005);
  const { digits } = digitsFrom(20261230);
  for (let turn = 0; turn < 1_000; turn++) {
    const [a, b] = [digits(10 ** 8) / 100, digits(10 ** 6) / 100];
    expect(quick.plus(a, b)).toBe(exactRound(exactSum([a, b]), 6));
    expect(quick.times(a, b)).toBeDefined();
  }
  expect(quick.over(1, 3)).toBeUndefined();
  expect(quick.over(1, 0)).toBeUndefined();
  expect(quick.plus(0.0000001, 1)).toBeUndefined();
  expect(quick.times(1e15, 3)).toBeUndefined();
});

it("adds up, averages and rounds as exact fractions do, also for large amounts", () => {
  const { digits, amount } = digitsFrom(20261232);
  for (let turn = 0; turn < 2_000; turn++) {
    const amounts = Array.from({ length: 1 + digits(20) }, () =>
      digits(3) ? amount(digits(8)) : digits(10 ** 9) * 1000 + digits(100) / 100,
    );
    const sum = exactSum(amounts);
    const places = digits(10);
    expect(sumAmounts(amounts)).toBe(exactRound(sum, 10));
    expect(averageAmount(amounts, places)).toBe(
      exactRound(exactOver(sum, exactOf(amounts.length)), places),
    );
    const [first = 0] = amounts;
    const up = roundAmountUp(first, places);
    expect(up instanceof Fraction ? up.toNumber() : up).toBe(
      exactRound(exactOf(first), places, "up"),
    );
  }
  expect(averageAmount([])).toBeNull();
});
