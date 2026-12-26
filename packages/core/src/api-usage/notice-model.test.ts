import { expect, it } from "vitest";
import { apiUsageCrossings, validApiNoticeThresholds } from "./notice-model";

it("accepts one to five distinct whole percentages in the permitted range", () => {
  expect(validApiNoticeThresholds([80, 100])).toBe(true);
  expect(validApiNoticeThresholds([1, 20, 40, 80, 100])).toBe(true);
  for (const invalid of [[], [0], [101], [80.5], [80, 80], [1, 2, 3, 4, 5, 6]])
    expect(validApiNoticeThresholds(invalid)).toBe(false);
});

it("rearms only the thresholds the rolling usage dipped below", () => {
  const state = { enabled: true, thresholds: [80, 100], notified: [80, 100] };
  expect(apiUsageCrossings(state, 10, 12, 10)).toEqual({
    notified: [80, 100],
    newlyReached: [],
  });
  expect(apiUsageCrossings(state, 8, 10, 10)).toEqual({
    notified: [80, 100],
    newlyReached: [100],
  });
  expect(apiUsageCrossings(state, 7, 8, 10)).toEqual({
    notified: [80],
    newlyReached: [80],
  });
  expect(apiUsageCrossings({ ...state, enabled: false }, 7, 10, 10)).toEqual({
    notified: [],
    newlyReached: [],
  });
});
