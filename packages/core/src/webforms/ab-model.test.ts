import { describe, expect, it } from "vitest";
import {
  type AbCounts,
  type AbDesign,
  type AbEnding,
  abChanges,
  abEnd,
  abFixedField,
  abLeader,
  abRates,
  revertAbChange,
} from "./ab-model";
import type { WebformField } from "./types";

const ZONE = "Europe/Istanbul";
const at = (value: string) => new Date(value);
const field = (fieldApiName: string, extra: Partial<WebformField> = {}): WebformField => ({
  fieldApiName,
  label: fieldApiName,
  required: false,
  hidden: false,
  helpText: "",
  ...extra,
});

describe("the end of a test", () => {
  const start = at("2026-01-31T09:30:20.500Z");
  const end = (ending: AbEnding, zone = ZONE, from = start) => {
    const { at: when, problem } = abEnd(ending, from, zone);
    return [when.toISOString(), problem];
  };

  it("counts days, weeks and months in the calendar of the organization", () => {
    expect(end({ kind: "duration", count: 2, unit: "day" })).toEqual([
      "2026-02-02T09:30:20.500Z",
      null,
    ]);
    expect(end({ kind: "duration", count: 1, unit: "week" })[0]).toBe("2026-02-07T09:30:20.500Z");
    // January the 31st plus one month is the last day of February.
    expect(end({ kind: "duration", count: 1, unit: "month" })[0]).toBe("2026-02-28T09:30:20.500Z");
  });

  it("keeps the time of day when the clocks change", () => {
    const spring = at("2026-03-28T12:00:00Z");
    expect(end({ kind: "duration", count: 1, unit: "day" }, "Europe/Berlin", spring)[0]).toBe(
      "2026-03-29T11:00:00.000Z",
    );
  });

  it("takes in the whole last day", () => {
    expect(end({ kind: "date", on: "2026-02-10" })).toEqual(["2026-02-10T21:00:00.000Z", null]);
    expect(end({ kind: "date", on: "2026-01-31" })[1]).toBeNull();
    expect(end({ kind: "date", on: "2026-01-30" })[1]).toBe("past");
  });

  it("allows three months and no more", () => {
    expect(end({ kind: "duration", count: 3, unit: "month" })[1]).toBeNull();
    expect(end({ kind: "duration", count: 4, unit: "month" })[1]).toBe("tooLong");
    expect(end({ kind: "duration", count: 90, unit: "day" })[1]).toBe("tooLong");
    expect(end({ kind: "duration", count: 89, unit: "day" })[1]).toBeNull();
    expect(end({ kind: "date", on: "2026-04-29" })[1]).toBeNull();
    expect(end({ kind: "date", on: "2026-04-30" })[1]).toBe("tooLong");
    expect(end({ kind: "visitors", count: 5 })).toEqual(["2026-04-30T09:30:20.500Z", null]);
  });
});

const counts = (
  position: number,
  visitors: number,
  started: number,
  submissions: number,
  complete: number,
): AbCounts & { position: number } => ({
  position,
  visitors,
  started,
  submissions,
  complete,
  filled: {},
});
const leader = (...all: ReturnType<typeof counts>[]) => abLeader(all)?.position ?? null;

describe("the winner", () => {
  it("has the highest conversion, not the most submissions", () => {
    expect(leader(counts(0, 100, 50, 20, 20), counts(1, 10, 5, 3, 0))).toBe(1);
  });
  it("is, on a tie, the one fewer people gave up on", () => {
    expect(leader(counts(0, 30, 20, 10, 10), counts(1, 3, 1, 1, 0))).toBe(1);
  });
  it("is then the one with more complete submissions", () => {
    expect(leader(counts(0, 30, 20, 10, 5), counts(1, 30, 20, 10, 6))).toBe(1);
  });
  it("is then the original", () => {
    expect(leader(counts(1, 3, 2, 1, 1), counts(0, 30, 20, 10, 10))).toBe(0);
    expect(leader(counts(2, 6, 4, 2, 2), counts(1, 3, 2, 1, 1), counts(0, 9, 9, 0, 0))).toBe(1);
  });
  it("is nobody while nothing was sent", () => {
    expect(leader(counts(0, 5, 2, 0, 0), counts(1, 0, 0, 0, 0))).toBeNull();
    expect(leader()).toBeNull();
  });
});

describe("rates", () => {
  const original = counts(0, 200, 40, 20, 5);
  it("compares a variant with the original", () => {
    expect(abRates(counts(1, 100, 30, 15, 15), original)).toEqual({
      conversion: 0.15,
      abandon: 0.5,
      complete: 1,
      improvement: expect.closeTo(0.5),
    });
    expect(abRates(original, original).improvement).toBeNull();
  });
  it("has no improvement over an original without conversions", () => {
    expect(abRates(counts(1, 10, 5, 5, 5), counts(0, 10, 5, 0, 0)).improvement).toBeNull();
  });
  it("is zero, not NaN, without visitors", () => {
    expect(abRates(counts(1, 0, 0, 0, 0), original)).toEqual({
      conversion: 0,
      abandon: 0,
      complete: 0,
      improvement: -1,
    });
  });
});

describe("changes against the original", () => {
  const original: AbDesign = {
    fields: [field("Last_Name", { required: true }), field("Company"), field("Email")],
    buttonLabel: "Send",
    style: {},
  };
  const variant: AbDesign = {
    fields: [
      field("Email", { label: "Your e-mail", required: true }),
      field("Last_Name", { required: true }),
      field("Phone"),
    ],
    buttonLabel: "Go",
    style: { font: "serif", background: "#ffffff" },
  };

  it("lists every one", () => {
    expect(abChanges(original, variant).map((change) => change.kind)).toEqual([
      "removed",
      "label",
      "required",
      "added",
      "order",
      "buttonLabel",
      "style",
      "style",
    ]);
    expect(abChanges(original, original)).toEqual([]);
  });

  it("does not see an order in a field that was only added", () => {
    const more = { ...original, fields: [field("Phone"), ...original.fields] };
    expect(abChanges(original, more).map((change) => change.kind)).toEqual(["added"]);
  });

  it("takes back one change and leaves the others", () => {
    const before = abChanges(original, variant);
    for (const change of before) {
      const after = abChanges(original, revertAbChange(original, variant, change));
      expect(after, change.kind).not.toContainEqual(change);
      expect(after.length, change.kind).toBe(before.length - 1);
    }
  });

  it("is the original again once all are taken back, in any order", () => {
    for (const from of [0, -1]) {
      let left = variant;
      for (let step = 0; step < 20; step += 1) {
        const change = abChanges(original, left).at(from);
        if (!change) break;
        left = revertAbChange(original, left, change);
      }
      expect(abChanges(original, left)).toEqual([]);
      expect(left.fields).toEqual(original.fields);
    }
  });
});

it("keeps hidden fields and boxes that must be ticked", () => {
  expect(abFixedField(field("Lead_Source", { hidden: true }), "picklist")).toBe(true);
  expect(abFixedField(field("Consent", { required: true }), "boolean")).toBe(true);
  expect(abFixedField(field("Newsletter"), "boolean")).toBe(false);
  expect(abFixedField(field("Company", { required: true }), "text")).toBe(false);
});
