import { addZonedDays, wallTimeOf } from "../time-zone";
import type { CadenceStepDelay } from "./types";

/**
 * Due instant `delay` after `baseDate`. Minutes and hours are exact; days keep the wall-clock time
 * of the organization's zone. Past-due work after downtime runs once, never back-filled.
 */
export function computeDueAt(baseDate: Date, delay: CadenceStepDelay, timeZone = "UTC"): Date {
  if (delay.amount <= 0) return new Date(baseDate.getTime());
  if (delay.unit === "days") return addZonedDays(baseDate, delay.amount, timeZone);
  const unit = delay.unit === "minutes" ? 60_000 : 3_600_000;
  return new Date(baseDate.getTime() + delay.amount * unit);
}

/** `Due_Date` of an automated task: the calendar day in `timeZone`, `offsetDays` after `from`. */
export function dueDateAfter(from: Date, offsetDays: number, timeZone = "UTC"): string {
  return wallTimeOf(addZonedDays(from, offsetDays, timeZone), timeZone).slice(0, 10);
}
