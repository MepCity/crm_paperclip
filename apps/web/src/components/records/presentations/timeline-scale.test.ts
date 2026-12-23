import { expect, test } from "vitest";
import {
  nearestShownDay,
  nextWindow,
  periodStart,
  shiftDay,
  spanOnScale,
  timelineScale,
} from "./timeline-scale";

const always = () => true;
const weekdays = (day: string) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

test("periods start on the first day of the week, month and quarter", () => {
  // 2026-12-23 is a Wednesday.
  expect(periodStart("2026-12-23", "day")).toBe("2026-12-23");
  expect(periodStart("2026-12-23", "week")).toBe("2026-12-21");
  expect(periodStart("2026-12-23", "week", 0, 0)).toBe("2026-12-20");
  expect(periodStart("2026-12-23", "month", 1)).toBe("2027-01-01");
  expect(periodStart("2026-12-23", "quarter")).toBe("2026-10-01");
  expect(periodStart("2026-12-23", "quarter", -1)).toBe("2026-07-01");
  expect(nextWindow("2026-12-01", "month", -1)).toBe("2026-06-01");
});

test("working days only leaves the days off out of the scale", () => {
  const all = timelineScale("2026-12-21", "week", always);
  expect(all.days).toHaveLength(56);
  const working = timelineScale("2026-12-21", "week", weekdays);
  expect(working.days).toHaveLength(40);
  expect(working.periods[1]).toEqual({ from: "2026-12-28", start: 5, length: 5 });
  // Saturday is next to Friday, Sunday next to Monday.
  expect(nearestShownDay("2026-12-26", weekdays)).toBe("2026-12-25");
  expect(nearestShownDay("2026-12-27", weekdays)).toBe("2026-12-28");
  expect(shiftDay("2026-12-25", 1, weekdays)).toBe("2026-12-28");
  expect(shiftDay("2026-12-28", -2, weekdays)).toBe("2026-12-24");
});

test("a span is cut off at the ends of the scale and says on which side it is missing", () => {
  const scale = timelineScale("2026-12-21", "day", always);
  expect(spanOnScale(scale, "2026-12-22", "2026-12-24")).toEqual({
    from: 1,
    to: 4,
    cutStart: false,
    cutEnd: false,
  });
  expect(spanOnScale(scale, "2026-01-01", "2027-06-01")).toEqual({
    from: 0,
    to: 14,
    cutStart: true,
    cutEnd: true,
  });
  expect(spanOnScale(scale, "2026-12-01", "2026-12-20")).toEqual({ side: "before" });
  expect(spanOnScale(scale, "2027-02-01", "2027-02-03")).toEqual({ side: "after" });
});
