import { addDays, startOfZonedDay, zonedDay } from "./format";

/** The times the usage pages of processes can be asked about; days are those of the reader. */
export const USAGE_PERIODS = [
  "all",
  "today",
  "last7",
  "last30",
  "last90",
  "thisMonth",
  "lastMonth",
] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];
export const usagePeriod = (value: unknown): UsagePeriod =>
  USAGE_PERIODS.find((known) => known === value) ?? "all";

/** Milliseconds; `before` itself is no longer inside. */
export interface Span {
  from: number;
  before: number;
}
export const ALWAYS: Span = { from: Number.NEGATIVE_INFINITY, before: Number.POSITIVE_INFINITY };
export const isWithin = (at: number, { from, before }: Span) => at >= from && at < before;

/** "The last 7 days" are today and the six days before it. */
export function spanOf(period: UsagePeriod, now: Date, timeZone: string): Span {
  if (period === "all") return ALWAYS;
  const today = zonedDay(now, timeZone);
  const start = (day: string) => startOfZonedDay(day, timeZone);
  const tomorrow = start(addDays(today, 1));
  if (period === "today") return { from: start(today), before: tomorrow };
  const month = `${today.slice(0, 7)}-01`;
  if (period === "thisMonth") return { from: start(month), before: tomorrow };
  if (period === "lastMonth")
    return { from: start(`${addDays(month, -1).slice(0, 7)}-01`), before: start(month) };
  const days = { last7: 7, last30: 30, last90: 90 }[period];
  return { from: start(addDays(today, 1 - days)), before: tomorrow };
}
