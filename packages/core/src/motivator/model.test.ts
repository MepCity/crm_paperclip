import { expect, it } from "vitest";
import { CALENDAR_FISCAL_YEAR } from "../format";
import { sumAmounts } from "../records/decimal";
import { gameState, periodOf, ranked, roundsFit, roundsOf, targetState } from "./model";
import { pointsOf, tallyOf } from "./tally";

it("cuts periods like the groups of a report", () => {
  const year = { ...CALENDAR_FISCAL_YEAR };
  expect(periodOf("day", "2026-12-23", year)).toEqual({ from: "2026-12-23", to: "2026-12-23" });
  expect(periodOf("week", "2026-12-27", year)).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  expect(periodOf("month", "2028-02-10", year)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  expect(periodOf("year", "2026-12-23", year)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
});

it("repeats a game without gaps over whole months and stops on the day it was ended", () => {
  const months = {
    from: "2026-01-01",
    to: "2026-01-31",
    repeat: { unit: "month" as const, rounds: 3 },
  };
  expect(roundsOf(months)).toEqual([
    { from: "2026-01-01", to: "2026-01-31" },
    { from: "2026-02-01", to: "2026-02-28" },
    { from: "2026-03-01", to: "2026-03-31" },
  ]);
  expect(roundsFit(months)).toBe(true);
  expect(roundsFit({ ...months, to: "2026-02-01" })).toBe(false);
  expect(roundsFit({ ...months, to: "2026-01-08", repeat: { unit: "week", rounds: 2 } })).toBe(
    false,
  );
  const ended = { ...months, endedOn: "2026-02-10" };
  expect(roundsOf(ended).at(-1)).toEqual({ from: "2026-02-01", to: "2026-02-10" });
  expect(gameState(ended, "2026-02-10")).toBe("completed");
  expect(gameState(months, "2025-12-31")).toBe("upcoming");
  expect(gameState(months, "2026-03-31")).toBe("running");
  expect(gameState(months, "2026-04-01")).toBe("completed");
});

it("says whether a target is on track by the days that passed", () => {
  const june = { from: "2026-06-01", to: "2026-06-30" };
  expect(targetState(50, 100, june, "2026-06-15")).toBe("on_track");
  expect(targetState(49, 100, june, "2026-06-15")).toBe("off_track");
  expect(targetState(100, 100, june, "2026-06-02")).toBe("achieved");
  expect(targetState(99, 100, june, "2026-07-01")).toBe("missed");
});

it("shares a place between equal points", () => {
  const rows = [3, 5, 5, 1].map((points, index) => ({ name: `n${index}`, points }));
  expect(ranked(rows).map((row) => row.rank)).toEqual([1, 1, 3, 4]);
});

it("adds up by the organization's day without the dust of fractions", () => {
  const kpi = {
    name: "Won",
    module: "Deals",
    timeField: "At",
    recipient: "Owner",
    criteria: null,
    points: { kind: "field" as const, field: "Amount" },
  };
  const row = (Amount: unknown, At: string, extra = {}) =>
    ({ id: "x", fields: { Owner: "u", Amount, At, ...extra } }) as never;
  const tally = tallyOf(
    [
      row(0.1, "2026-06-01"),
      row(0.2, "2026-06-01"),
      row(10, "2026-06-02", { Exchange_Rate: 40.555 }),
      row(null, "2026-06-01"),
      row(7, ""),
      // Already the next day in Istanbul.
      row(1000, "2026-06-02T21:30:00Z"),
    ],
    kpi,
    [{ apiName: "Amount", dataType: "currency" }] as never,
    "Europe/Istanbul",
  );
  expect(pointsOf(tally, ["u"], { from: "2026-06-01", to: "2026-06-01" })).toBe(0.3);
  expect(pointsOf(tally, ["u", "nobody"], { from: "2026-06-01", to: "2026-06-02" })).toBe(405.85);
  expect(pointsOf(tally, ["u"], { from: "2026-06-03", to: "2026-06-03" })).toBe(1000);
  expect(sumAmounts([0.1, 0.2])).toBe(0.3);
});
