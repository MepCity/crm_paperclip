import { describe, expect, it } from "vitest";
import {
  adviceFor,
  cycleOf,
  isMet,
  measured,
  programInputSchema,
  type Requirement,
  type Tier,
  tierOutcome,
} from "./model";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const requirement = (n: number, extra: Partial<Requirement> = {}): Requirement => ({
  id: uuid(n),
  name: `Requirement ${n}`,
  description: "",
  module: "Deals",
  criteria: null,
  count: "sum",
  field: "Amount",
  dateField: "Closing_Date",
  min: 100,
  max: null,
  ...extra,
});
const tier = (n: number, name: string, requirements: Requirement[] = []): Tier => ({
  id: uuid(n),
  name,
  match: "all",
  requirements,
});
const input = {
  name: "Resellers",
  description: "",
  kind: "tiered",
  cycle: "quarter",
  startMonth: 1,
  stayCycles: 1,
  tiers: [tier(1, "Bronze"), tier(2, "Silver"), tier(3, "Gold")],
  benefits: [],
};

describe("periods of a program", () => {
  it.each([
    ["month", 1, "2026-05-20", 0, "2026-05-01", "2026-05-31"],
    ["quarter", 1, "2026-05-20", 0, "2026-04-01", "2026-06-30"],
    ["quarter", 2, "2026-01-31", 0, "2025-11-01", "2026-01-31"],
    ["half", 4, "2026-03-31", 0, "2025-10-01", "2026-03-31"],
    ["year", 4, "2026-03-31", 0, "2025-04-01", "2026-03-31"],
    ["month", 1, "2026-01-10", 1, "2025-12-01", "2025-12-31"],
    ["quarter", 1, "2026-01-10", 2, "2025-07-01", "2025-09-30"],
    ["year", 3, "2024-02-29", 0, "2023-03-01", "2024-02-29"],
  ] as const)("%s from month %i: %s, %i back", (cycle, startMonth, day, back, from, to) => {
    expect(cycleOf({ cycle, startMonth }, day, back)).toEqual({ from, to });
  });
});

describe("requirements", () => {
  const rows = [
    { day: "2026-05-01", value: 0.1 },
    { day: "2026-05-31", value: 0.2 },
    { day: "2026-06-01", value: 50 },
  ];
  const may = { from: "2026-05-01", to: "2026-05-31" };
  it("counts, adds up and averages only the records of the period", () => {
    expect(measured("count", rows, may)).toBe(2);
    expect(measured("sum", rows, may)).toBe(0.3);
    expect(measured("average", rows, may)).toBe(0.15);
    expect(measured("sum", [], may)).toBe(0);
    expect(measured("average", [], may)).toBeNull();
    const halves = [1, 1.01].map((value) => ({ day: may.from, value }));
    expect(measured("average", halves, may)).toBe(1.01);
  });
  it("meets a least and a most, and no average of nothing", () => {
    expect(isMet(100, { min: 100, max: null })).toBe(true);
    expect(isMet(99, { min: 100, max: null })).toBe(false);
    expect(isMet(4, { min: null, max: 3 })).toBe(false);
    expect(isMet(3, { min: 1, max: 3 })).toBe(true);
    expect(isMet(null, { min: null, max: 3 })).toBe(false);
  });
  it("asks for all of a tier or one of them", () => {
    const both = [requirement(10, { min: 1 }), requirement(11, { min: 60 })];
    const at = (match: Tier["match"]) =>
      tierOutcome({ ...tier(1, "Bronze", both), match }, () => rows, {
        from: "2026-06-01",
        to: "2026-06-30",
      }).met;
    expect([at("all"), at("any")]).toEqual([false, true]);
    expect(tierOutcome(tier(1, "Bronze"), () => rows, may).met).toBe(true);
  });
});

describe("advice", () => {
  const tiers = input.tiers;
  const period = (met: boolean[], counts = true) => ({
    counts,
    tiers: tiers.map(({ id }, index) => ({
      tierId: id,
      met: met[index] === true,
      requirements: [],
    })),
  });
  it("speaks for the highest tier that was met", () => {
    expect(adviceFor(tiers, uuid(1), [period([true, true, true])], 1)).toEqual({
      kind: "raise",
      tierId: uuid(3),
    });
    expect(adviceFor(tiers, uuid(3), [period([true, true, true])], 1)).toEqual({ kind: "keep" });
  });
  it("speaks for a lower tier only after enough missed periods in a row", () => {
    const missed = period([true, false, false]);
    expect(adviceFor(tiers, uuid(3), [missed], 1)).toEqual({ kind: "lower", tierId: uuid(1) });
    expect(adviceFor(tiers, uuid(3), [missed, period([true, true, true])], 2)).toEqual({
      kind: "keep",
    });
    expect(adviceFor(tiers, uuid(3), [missed, missed], 2)).toMatchObject({ kind: "lower" });
    // A period before the partner came to the tier is not held against it.
    expect(adviceFor(tiers, uuid(3), [missed, period([], false)], 2)).toEqual({ kind: "keep" });
    // There is nothing below the lowest tier.
    expect(adviceFor(tiers, uuid(1), [period([])], 1)).toEqual({ kind: "keep" });
  });
});

describe("program input", () => {
  const taken = (change: object) => programInputSchema.safeParse({ ...input, ...change }).success;
  it("takes up to three named tiers and one nameless tier without tiers", () => {
    expect(taken({})).toBe(true);
    expect(taken({ tiers: [...input.tiers, tier(4, "Platinum")] })).toBe(false);
    expect(taken({ tiers: [tier(1, "Bronze"), tier(2, "bronze")] })).toBe(false);
    expect(taken({ tiers: [tier(1, "")] })).toBe(false);
    expect(taken({ kind: "flat", tiers: [tier(1, "")] })).toBe(true);
    expect(taken({ kind: "flat" })).toBe(false);
  });
  it("asks for a target that can be met and a number to add up", () => {
    const with1 = (extra: Partial<Requirement>) =>
      taken({ tiers: [tier(1, "Bronze", [requirement(9, extra)])] });
    expect(with1({})).toBe(true);
    expect(with1({ min: null })).toBe(false);
    expect(with1({ min: 5, max: 4 })).toBe(false);
    expect(with1({ field: null })).toBe(false);
    expect(with1({ count: "count" })).toBe(false);
    expect(with1({ count: "count", field: null })).toBe(true);
  });
  it("gives a benefit only to tiers of the program, as a number when it is one", () => {
    const benefit = (values: Record<string, string>, kind = "number") =>
      taken({ benefits: [{ id: uuid(20), name: "Discount", description: "", kind, values }] });
    expect(benefit({ [uuid(1)]: "10" })).toBe(true);
    expect(benefit({ [uuid(1)]: "ten" })).toBe(false);
    expect(benefit({ [uuid(1)]: "ten" }, "text")).toBe(true);
    expect(benefit({ [uuid(7)]: "10" })).toBe(false);
  });
});
