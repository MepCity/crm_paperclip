import { expect, it } from "vitest";
import { activityDue, formatActivityRibbonDate } from "./activity-due";

const format = { locale: "en-US", timeZone: "Europe/Istanbul" } as Parameters<
  typeof activityDue
>[1];
// 00:30 on 11 July in Istanbul, still 10 July in UTC.
const now = new Date("2026-07-10T21:30:00Z");

it.each([
  ["task", "2026-07-10", "overdue"],
  ["task", "2026-07-11", "today"],
  ["task", "2026-07-12", "upcoming"],
  ["call", "2026-07-10T21:10:00Z", "overdue"],
  ["call", "2026-07-11T09:00:00Z", "today"],
  ["meeting", "2026-07-10T21:10:00Z", "today"],
  ["meeting", "2026-07-11T21:10:00Z", "upcoming"],
] as const)("a %s at %s is %s", (kind, date, due) => {
  expect(activityDue({ kind, date }, format, now)).toBe(due);
});

it("says nothing about an activity without a date", () => {
  expect(activityDue({ kind: "task", date: null }, format, now)).toBeNull();
});

it("formats activity ribbon dates as short month and day in the reader's language", () => {
  expect(formatActivityRibbonDate("2026-07-02", { ...format, language: "tr" })).toBe("Tem 2");
  expect(formatActivityRibbonDate("2026-07-02", { ...format, language: "en" })).toBe("Jul 2");
  expect(formatActivityRibbonDate("2026-10-13T22:30:00Z", { ...format, language: "tr" })).toBe(
    "Eki 14",
  );
  expect(formatActivityRibbonDate(null, format)).toBeNull();
});
