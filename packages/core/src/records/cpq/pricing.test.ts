import { describe, expect, it } from "vitest";
import type { RulePrice } from "./model";
import { rangeProblems, rulePrice } from "./pricing";

const list = (price: RulePrice, quantity: number, unitPrice: number | null = 100, places = 2) =>
  rulePrice("List_Price", price, { quantity, unitPrice }, places);
const discount = (price: RulePrice, quantity: number, unitPrice: number | null = 100) =>
  rulePrice("Discount", price, { quantity, unitPrice }, 2);
const ranges = [
  { from: 1, to: 10, value: 90 },
  { from: 11, to: 20, value: 80 },
];
const volume = (base: "rate" | "absolute", method: "flat" | "slab"): RulePrice => ({
  kind: "volume",
  base,
  method,
  ranges,
});

describe("prices of a rule", () => {
  it("takes a share of the unit price or an amount as entered", () => {
    expect(list({ kind: "direct", base: "rate", value: 90 }, 1, 1.15)).toEqual({
      List_Price: 1.04, // 1.035 exactly; a plain product gives 1.0349999…
    });
    expect(list({ kind: "direct", base: "rate", value: 33.33 }, 1, 100, 0)).toEqual({
      List_Price: 33,
    });
    expect(list({ kind: "direct", base: "absolute", value: 0.123456789 }, 3)).toEqual({
      List_Price: 0.123456789,
    });
  });

  it("needs the product's price for a share, not for an amount", () => {
    expect(list({ kind: "direct", base: "rate", value: 90 }, 1, null)).toBeNull();
    expect(list({ kind: "direct", base: "absolute", value: 5 }, 1, null)).toEqual({
      List_Price: 5,
    });
  });

  it("prices the whole quantity by one range, and says nothing outside of them", () => {
    expect(list(volume("rate", "flat"), 10)).toEqual({ List_Price: 90 });
    expect(list(volume("rate", "flat"), 11)).toEqual({ List_Price: 80 });
    expect(list(volume("rate", "flat"), 21)).toBeNull();
    // Half a unit over ten belongs to the next range.
    expect(list(volume("rate", "flat"), 10.5)).toEqual({ List_Price: 80 });
    expect(list(volume("rate", "flat"), 0.5)).toEqual({ List_Price: 90 });
  });

  it("averages the slabs so that the line total is right to the cent", () => {
    // 10 × 90 + 5 × 80 = 1300 over 15 units
    expect(list(volume("rate", "slab"), 15)).toEqual({ List_Price: 86.666666667 });
    // Units over the last range cost the unit price: 900 + 800 + 5 × 100
    expect(list(volume("rate", "slab"), 25)).toEqual({ List_Price: 88 });
    expect(list(volume("absolute", "slab"), 25, null)).toBeNull();
  });

  it("never takes off more than the line costs", () => {
    const off: RulePrice = { kind: "direct", base: "absolute", value: 120 };
    expect(discount(off, 3)).toEqual({ Discount: 300, Discount_Percentage: null });
    expect(discount({ ...off, value: 0.335 }, 3)).toEqual({
      Discount: 1.01,
      Discount_Percentage: null,
    });
  });

  it("keeps a plain percentage as one, and adds up the slabs as an amount", () => {
    expect(discount({ kind: "direct", base: "rate", value: 12.5 }, 3)).toEqual({
      Discount: 0,
      Discount_Percentage: 12.5,
    });
    const slabs: RulePrice = {
      kind: "volume",
      base: "rate",
      method: "slab",
      ranges: [
        { from: 1, to: 10, value: 0 },
        { from: 11, to: 20, value: 10 },
      ],
    };
    expect(discount(slabs, 15, 9.99)).toEqual({ Discount: 5, Discount_Percentage: null }); // 4.995
    expect(discount(slabs, 25, 10)).toEqual({ Discount: 10, Discount_Percentage: null });
  });

  it("finds gaps in order, overlaps and ends before beginnings", () => {
    expect(rangeProblems([{ from: 5, to: 4 }]).get("0.to")).toBe("order");
    expect(rangeProblems([{ from: 0, to: 1.5 }])).toEqual(
      new Map([
        ["0.from", "whole"],
        ["0.to", "whole"],
      ]),
    );
    const overlapping = [
      { from: 10, to: 20 },
      { from: 1, to: 10 },
    ];
    expect(rangeProblems(overlapping).get("0.from")).toBe("overlap");
    expect(rangeProblems([...ranges].reverse()).size).toBe(0);
  });
});
