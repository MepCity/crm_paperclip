import { errorText, ValidationError } from "../errors";
import { addDays, zonedDateTime, zonedDateTimeToInstant } from "../format";

export const BACKUP_FREQUENCIES = [
  "biweekly",
  "weekly",
  "monthly_date",
  "monthly_weekday",
] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];
/** The week number that means the last such weekday of the month. */
export const LAST_WEEK = 5;

export interface BackupScheduleInput {
  frequency: BackupFrequency;
  /** Sunday 0 … Saturday 6; every frequency but `monthly_date`. */
  weekday: number | null;
  /** 1–31; a shorter month runs on its last day. `monthly_date` only. */
  monthDay: number | null;
  /** 1–4, or 5 for the last one. `monthly_weekday` only. */
  monthWeek: number | null;
}

/** Backups start at night in the organization's time zone, when nobody waits for the server. */
const START = "02:00";

const within = (value: unknown, from: number, to: number): value is number =>
  Number.isInteger(value) && (value as number) >= from && (value as number) <= to;

export function validateBackupSchedule(raw: BackupScheduleInput): BackupScheduleInput {
  const errors: Record<string, ReturnType<typeof errorText>[]> = {};
  if (!BACKUP_FREQUENCIES.includes(raw.frequency))
    errors.frequency = [errorText("backupFrequency", "Choose how often the backup runs.")];
  const byDate = raw.frequency === "monthly_date";
  const byWeek = raw.frequency === "monthly_weekday";
  if (byDate && !within(raw.monthDay, 1, 31))
    errors.monthDay = [errorText("backupMonthDay", "Choose a day of the month.")];
  if (!byDate && !within(raw.weekday, 0, 6))
    errors.weekday = [errorText("backupWeekday", "Choose a day of the week.")];
  if (byWeek && !within(raw.monthWeek, 1, LAST_WEEK))
    errors.monthWeek = [errorText("backupMonthWeek", "Choose a week of the month.")];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    frequency: raw.frequency,
    weekday: byDate ? null : raw.weekday,
    monthDay: byDate ? raw.monthDay : null,
    monthWeek: byWeek ? raw.monthWeek : null,
  };
}

function fits(schedule: BackupScheduleInput, day: string): boolean {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (schedule.frequency === "monthly_date")
    return date === Math.min(schedule.monthDay ?? 1, length);
  if (new Date(Date.UTC(year, month - 1, date)).getUTCDay() !== schedule.weekday) return false;
  if (schedule.frequency !== "monthly_weekday") return true;
  return schedule.monthWeek === LAST_WEEK
    ? date + 7 > length
    : Math.ceil(date / 7) === schedule.monthWeek;
}

/**
 * The first run after `after`. `previous` is the run that is due now: every second week counts
 * from it, also when the server was off in between.
 */
export function nextBackupAfter(
  schedule: BackupScheduleInput,
  after: Date,
  timeZone: string,
  previous?: Date,
): Date {
  const twoWeeks = schedule.frequency === "biweekly" && previous;
  let day = zonedDateTime(twoWeeks ? previous : after, timeZone).date;
  if (twoWeeks) day = addDays(day, 14);
  const step = twoWeeks ? 14 : 1;
  for (let tries = 0; tries < 400; tries++, day = addDays(day, step)) {
    if (!twoWeeks && !fits(schedule, day)) continue;
    const at = zonedDateTimeToInstant(day, START, timeZone);
    if (at && at.getTime() > after.getTime()) return at;
  }
  throw new RangeError("No next backup");
}
