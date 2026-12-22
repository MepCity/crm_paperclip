import { computeDueAt as dueAfterDelay } from "../cadences/delays";
import type { JourneyActionTiming, JourneyDeadline } from "./types";

/** Due instant of a journey delay, with the rules of cadence delays. */
export function computeDueAt(
  baseDate: Date,
  delay: JourneyActionTiming | JourneyDeadline,
  timeZone = "UTC",
): Date {
  if (typeof delay === "string" || !("amount" in delay)) return new Date(baseDate.getTime());
  return dueAfterDelay(baseDate, { amount: delay.amount ?? 0, unit: delay.unit }, timeZone);
}
