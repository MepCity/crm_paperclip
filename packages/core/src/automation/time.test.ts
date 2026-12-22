import { describe, expect, it } from "vitest";
import type { RuleTrigger } from "./model";
import { fieldInstant, nextDateRun, shift } from "./time";

const IST = "Europe/Istanbul";
const iso = (value: number | null) => (value === null ? null : new Date(value).toISOString());
const trigger = (
  values: Partial<Extract<RuleTrigger, { kind: "date" }>> = {},
): Extract<RuleTrigger, { kind: "date" }> => ({
  kind: "date",
  field: "Closing_Date",
  amount: 0,
  unit: "days",
  direction: "on",
  time: "09:00",
  recurrence: "once",
  ...values,
});

describe("rule times", () => {
  it("reads a day at the organization's local time, not at UTC midnight", () => {
    expect(iso(fieldInstant("2026-12-24", IST))).toBe("2026-12-23T21:00:00.000Z");
    expect(iso(fieldInstant("2026-12-24", IST, "09:00"))).toBe("2026-12-24T06:00:00.000Z");
    // 22:30 UTC is already the 25th in Istanbul.
    expect(iso(fieldInstant("2026-12-24T22:30:00Z", IST, "09:00"))).toBe(
      "2026-12-25T06:00:00.000Z",
    );
    expect(fieldInstant(null, IST)).toBeNull();
    expect(fieldInstant("soon", IST)).toBeNull();
  });

  it("keeps the local time of day across a clock change", () => {
    const before = Date.parse("2026-10-24T08:00:00Z"); // 10:00 in Berlin, summer time
    expect(iso(shift(before, 1, "days", "Europe/Berlin"))).toBe("2026-10-25T09:00:00.000Z");
    expect(iso(shift(before, 24, "hours", "Europe/Berlin"))).toBe("2026-10-25T08:00:00.000Z");
  });

  it("ends a month shift on the last day of a short month", () => {
    expect(iso(shift(Date.parse("2026-01-31T09:00:00Z"), 1, "months", IST))).toBe(
      "2026-02-28T09:00:00.000Z",
    );
  });

  it("finds the next run before, on and after a date", () => {
    const from = Date.parse("2026-12-22T00:00:00Z");
    const run = (values: Parameters<typeof trigger>[0]) =>
      iso(nextDateRun(trigger(values), "2026-12-24", from, IST));
    expect(run({})).toBe("2026-12-24T06:00:00.000Z");
    expect(run({ amount: 1, direction: "before" })).toBe("2026-12-23T06:00:00.000Z");
    expect(run({ amount: 1, unit: "weeks", direction: "after" })).toBe("2026-12-31T06:00:00.000Z");
    expect(run({ amount: 5, direction: "before" })).toBeNull();
  });

  it("repeats monthly and yearly, also for a date long ago", () => {
    const from = Date.parse("2026-12-22T00:00:00Z");
    expect(iso(nextDateRun(trigger({ recurrence: "yearly" }), "1990-03-05", from, IST))).toBe(
      "2027-03-05T06:00:00.000Z",
    );
    expect(iso(nextDateRun(trigger({ recurrence: "monthly" }), "2026-01-31", from, IST))).toBe(
      "2026-12-31T06:00:00.000Z",
    );
  });

  it("counts business days without days off and holidays", () => {
    const friday = Date.parse("2026-12-25T07:00:00Z"); // 10:00 in Istanbul
    const work = { days: [1, 2, 3, 4, 5], holidays: new Set(["2026-12-28"]) };
    const at = (amount: number) => iso(shift(friday, amount, "business_days", IST, work));
    expect(at(0)).toBe("2026-12-25T07:00:00.000Z");
    expect(at(1)).toBe("2026-12-29T07:00:00.000Z");
    expect(at(5)).toBe("2027-01-04T07:00:00.000Z");
    expect(at(-5)).toBe("2026-12-18T07:00:00.000Z");
    // Without a setting Monday to Friday counts.
    expect(iso(shift(friday, 1, "business_days", IST))).toBe("2026-12-28T07:00:00.000Z");
    expect(
      iso(
        nextDateRun(
          trigger({ amount: 1, unit: "business_days", direction: "before" }),
          "2026-12-29",
          Date.parse("2026-12-22T00:00:00Z"),
          IST,
          work,
        ),
      ),
    ).toBe("2026-12-25T06:00:00.000Z");
  });
});
