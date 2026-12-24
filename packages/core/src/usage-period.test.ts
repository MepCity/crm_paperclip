import { expect, it } from "vitest";
import { spanOf } from "./usage-period";

const span = (period: Parameters<typeof spanOf>[0], now: string, zone: string) => {
  const { from, before } = spanOf(period, new Date(now), zone);
  return [new Date(from).toISOString(), new Date(before).toISOString()];
};

it("begins and ends periods with the days of the reader", () => {
  expect(span("today", "2026-12-31T21:30:00Z", "Europe/Istanbul")).toEqual([
    ...["2026-12-31T21:00:00.000Z", "2027-01-01T21:00:00.000Z"],
  ]);
  expect(span("lastMonth", "2026-12-31T21:30:00Z", "Europe/Istanbul")).toEqual([
    ...["2026-11-30T21:00:00.000Z", "2026-12-31T21:00:00.000Z"],
  ]);
  expect(span("lastMonth", "2026-12-31T21:30:00Z", "UTC")).toEqual([
    ...["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"],
  ]);
  // The clocks went back in between: seven days are an hour longer.
  expect(span("last7", "2026-11-03T12:00:00Z", "America/New_York")).toEqual([
    ...["2026-10-28T04:00:00.000Z", "2026-11-04T05:00:00.000Z"],
  ]);
});
