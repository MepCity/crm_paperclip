import { addDays, startOfZonedDay, zonedDay } from "../format/zone";
import {
  type BookingCalendar,
  businessWindows,
  closureOf,
  type Interval,
  isRetired,
  serviceWindows,
} from "../records/booking";
import type { RecordInput } from "../records/contract";
import type { BookingConfig } from "./model";

export const minute = 60_000;
const overlaps = (a: Interval, b: Interval) => a.start < b.end && a.end > b.start;

export function bookingWeek(day: string, weekStartsOn: number): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday - weekStartsOn + 7) % 7));
}

export interface Occupied extends Interval {
  formId?: string;
  before?: number;
  after?: number;
}

export function publicBookingSlots({
  config,
  calendar,
  service,
  duration,
  range,
  busy,
  existing,
  appointmentStarts = [],
  formId,
  now,
}: {
  config: BookingConfig;
  calendar: BookingCalendar;
  service?: RecordInput;
  duration: number;
  range: Interval;
  busy: readonly Occupied[];
  existing: readonly Interval[];
  appointmentStarts?: readonly number[];
  formId: string;
  now: number;
}): number[] {
  if (!(duration > 0) || range.end <= range.start) return [];
  const earliest = Math.max(range.start, now + config.notice * minute);
  const zone = calendar.timeZone;
  const horizon = startOfZonedDay(addDays(zonedDay(now, zone), config.horizon + 1), zone) ?? now;
  const latest = Math.min(range.end, horizon);
  if (latest <= earliest) return [];
  const weekStartsOn = calendar.hours.weekStartsOn;
  const dayCounts = new Map<string, number>();
  const weekCounts = new Map<string, number>();
  for (const { start } of existing) {
    const day = zonedDay(start, zone);
    const week = bookingWeek(day, weekStartsOn);
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
    weekCounts.set(week, (weekCounts.get(week) ?? 0) + 1);
  }
  const search = { start: earliest, end: latest };
  const windows = service
    ? serviceWindows(service, search, calendar)
    : businessWindows(search, calendar);
  const closure = service ? closureOf(service) : null;
  const length = duration * minute;
  const step = config.step * minute;
  const capacity = service ? 1 : (config.perSlot ?? 1);
  const countsByStart = new Map<number, number>();
  for (const start of appointmentStarts)
    countsByStart.set(start, (countsByStart.get(start) ?? 0) + 1);
  const starts: number[] = [];
  for (const window of windows) {
    const first = window.start + Math.max(0, Math.ceil((earliest - window.start) / step)) * step;
    for (let start = first; start < latest && start + length <= window.end; start += step) {
      const end = start + length;
      if ((service && isRetired(service, start)) || (closure && overlaps({ start, end }, closure)))
        continue;
      const day = zonedDay(start, zone);
      const week = bookingWeek(day, weekStartsOn);
      if (
        (dayCounts.get(day) ?? 0) >= (config.perDay ?? Infinity) ||
        (weekCounts.get(week) ?? 0) >= (config.perWeek ?? Infinity)
      )
        continue;
      const padded = { start: start - config.before * minute, end: end + config.after * minute };
      let concurrent = 0;
      let blocked = false;
      for (const other of busy) {
        if (other.formId === formId && other.start === start && other.end === end) {
          concurrent++;
        } else if (
          overlaps(padded, {
            start: other.start - (other.before ?? 0) * minute,
            end: other.end + (other.after ?? 0) * minute,
          })
        ) {
          blocked = true;
          break;
        }
      }
      if (
        !blocked &&
        concurrent < capacity &&
        (countsByStart.get(start) ?? 0) < (config.perSlot ?? Infinity)
      )
        starts.push(start);
    }
  }
  return starts;
}
