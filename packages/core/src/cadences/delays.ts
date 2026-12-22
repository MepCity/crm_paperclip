import { addDays, zonedDay } from "../format/zone";
import { addZonedDays } from "../time-zone";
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

/** `Due_Date` of an automated task: `offsetDays` after the calendar day of `from` in `timeZone`. */
export function dueDateAfter(from: Date, offsetDays: number, timeZone: string): string {
  return addDays(zonedDay(from, timeZone), offsetDays);
}

/**
 * State of a call that automation asks the owner to make. Without it the record would count as a
 * call already made. An inbound call cannot be planned, so it is logged without a duration.
 */
export function callToMake(callType: "Outbound" | "Inbound"): Record<string, string> {
  return callType === "Inbound"
    ? { Call_Duration: "00:00" }
    : { Outgoing_Call_Status: "Scheduled" };
}
