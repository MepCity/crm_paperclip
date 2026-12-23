import { expect, it } from "vitest";
import { expectedBands, periodsBefore } from "./anomaly";
import { periodsBetween } from "./comparisons";

const months = (...amounts: (number | null)[]) =>
  amounts.map((amount, index) => ({
    key: `2026-${String(index + 1).padStart(2, "0")}-01`,
    amount,
  }));
const options = { unit: "month", end: "2026-12-31", adds: true, floor: 0 } as const;
const flags = (
  amounts: (number | null)[],
  change: Partial<Parameters<typeof expectedBands>[1]> = {},
) => expectedBands(months(...amounts), { ...options, ...change }).map((band) => band?.flag ?? null);

it("compares a period with up to six before it", () => {
  // 10, 12, 14: average 12, deviation 1.633, so 8.73 to 15.27.
  const band = expectedBands(months(10, 12, 14, 15), options)[3];
  expect(band?.low).toBeCloseTo(8.734, 3);
  expect(band?.high).toBeCloseTo(15.266, 3);
  expect(flags([10, 12, 14, 15])).toEqual([null, null, null, null]);
  expect(flags([10, 12, 14, 16])[3]).toBe("high");
  expect(flags([10, 12, 14, 8])[3]).toBe("low");
  // The seventh month before no longer counts.
  expect(flags([1000, 10, 10, 10, 10, 10, 10, 20])[7]).toBe("high");
  expect(expectedBands(months(10, 12), options)).toEqual([null, null]);
});

it("needs three values and more than a tenth of difference", () => {
  expect(expectedBands(months(5, null, null, 9), options)[3]).toBeNull();
  expect(flags([100, 100, 100, 109])[3]).toBeNull();
  expect(flags([100, 100, 100, 111])[3]).toBe("high");
  expect(expectedBands(months(0, 0, 9, 1), options)[3]?.low).toBe(0);
  expect(expectedBands(months(0, 0, 9, 1), { ...options, floor: null })[3]?.low).toBeLessThan(0);
});

it("does not call a running period low, nor judge one that has not begun", () => {
  const running = { end: "2026-04-10" };
  expect(flags([10, 10, 10, 1], running)[3]).toBeNull();
  expect(flags([10, 10, 10, 30], running)[3]).toBe("high");
  // An average can still move either way.
  expect(flags([10, 10, 10, 30], { ...running, adds: false })[3]).toBeNull();
  expect(expectedBands(months(10, 10, 10, 30), { ...options, end: "2026-03-31" })[3]).toBeNull();
});

it("counts periods across years", () => {
  expect(periodsBefore("2026-02-01", "month", 6)).toBe("2025-08-01");
  expect(periodsBefore("2026-01-05", "week", 2)).toBe("2025-12-22");
  expect(periodsBetween("2025-11-01", "2026-02-01", "month")).toBe(3);
  expect(periodsBetween("2026-01-01", "2025-07-01", "quarter")).toBe(-2);
  // Over the change to summer time.
  expect(periodsBetween("2026-03-23", "2026-04-06", "week")).toBe(2);
});
