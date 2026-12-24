import {
  CALENDAR_KINDS,
  CALENDAR_VIEWS,
  type CalendarPreferences,
  type CalendarView,
  DEFAULT_CALENDAR_PREFERENCES,
} from "./calendar-model";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A preference value as stored, or null when it is not one a user could have chosen. */
export function validCalendarPreferences(value: unknown): CalendarPreferences | null {
  if (!value || typeof value !== "object") return null;
  const { weekStartsOn, workDays, workStart, workEnd, defaultView, kinds } = value as Record<
    string,
    unknown
  >;
  if (
    !Number.isInteger(weekStartsOn) ||
    (weekStartsOn as number) < 0 ||
    (weekStartsOn as number) > 6
  )
    return null;
  if (
    !Array.isArray(workDays) ||
    workDays.length === 0 ||
    workDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  )
    return null;
  if (typeof workStart !== "string" || !TIME.test(workStart)) return null;
  if (typeof workEnd !== "string" || !(TIME.test(workEnd) || workEnd === "24:00")) return null;
  if (workEnd <= workStart) return null;
  if (!CALENDAR_VIEWS.includes(defaultView as CalendarView)) return null;
  return {
    weekStartsOn: weekStartsOn as number,
    workDays: [...new Set(workDays as number[])].sort(),
    workStart,
    workEnd,
    defaultView: defaultView as CalendarView,
    ...(Array.isArray(kinds)
      ? { kinds: CALENDAR_KINDS.filter((kind) => (kinds as unknown[]).includes(kind)) }
      : {}),
  };
}

export const minuteOfTime = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export { DEFAULT_CALENDAR_PREFERENCES };
