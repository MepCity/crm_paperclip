import {
  addDays,
  type CalendarDate,
  dateOrdinal,
  slotTime,
  type WallDateTime,
  wallMinute,
} from "./calendar-date";
import type { CalendarEvent } from "./layout-timed-events";

/** A range picked on a grid: a wall-time span, or whole days (inclusive) for all-day picks. */
export type CalendarSelection =
  | { allDay: false; start: WallDateTime; end: WallDateTime }
  | { allDay: true; startDay: CalendarDate; endDay: CalendarDate };

/** Where a drag put an item: a new wall start (and end for a resize), or a whole-day shift. */
export type CalendarMove =
  | { kind: "time"; start: WallDateTime; end?: WallDateTime }
  | { kind: "days"; days: number };

/** Minutes a drag snaps to, and the length of a range made by a single click. */
export const SNAP_MINUTES = 15;
export const CLICK_MINUTES = 60;

export const snapMinute = (minute: number, step = SNAP_MINUTES) => Math.round(minute / step) * step;

/** The wall time `minute` minutes after midnight of `day`; any number of days before or after. */
export function wallAt(day: CalendarDate, minute: number): WallDateTime {
  const days = Math.floor(minute / 1440);
  return slotTime(addDays(day, days), minute - days * 1440);
}

export function shiftWall(wall: WallDateTime, minutes: number): WallDateTime {
  const day = wall.slice(0, 10);
  return wallAt(day, wallMinute(wall) - dateOrdinal(day) * 1440 + minutes);
}

/** Last day an item covers: an exclusive midnight end belongs to the day before. */
export function lastDayOf(event: CalendarEvent): CalendarDate {
  const day = event.end.slice(0, 10);
  return event.end.endsWith("T00:00") && event.end > event.start ? addDays(day, -1) : day;
}

export interface DayBar {
  event: CalendarEvent;
  /** Zero-based first and last column within the row. */
  startColumn: number;
  endColumn: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/**
 * Bars of the items touching `days` (one week row): one bar per item across the days it covers,
 * stacked in lanes so that no two bars of a lane overlap. Longer items take the upper lanes.
 */
export function layoutDayBars(events: readonly CalendarEvent[], days: readonly CalendarDate[]) {
  const first = days[0];
  if (!first) return [];
  const origin = dateOrdinal(first);
  const last = days.length - 1;
  const bars = events
    .flatMap((event) => {
      const from = dateOrdinal(event.start.slice(0, 10)) - origin;
      const to = dateOrdinal(lastDayOf(event)) - origin;
      if (to < 0 || from > last || to < from) return [];
      return [
        {
          event,
          startColumn: Math.max(0, from),
          endColumn: Math.min(last, to),
          lane: 0,
          continuesBefore: from < 0,
          continuesAfter: to > last,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.startColumn - b.startColumn ||
        b.endColumn - b.startColumn - (a.endColumn - a.startColumn) ||
        Number(!!b.event.allDay) - Number(!!a.event.allDay) ||
        a.event.start.localeCompare(b.event.start) ||
        a.event.id.localeCompare(b.event.id),
    );
  const laneEnds: number[] = [];
  for (const bar of bars) {
    let lane = laneEnds.findIndex((end) => end < bar.startColumn);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = bar.endColumn;
    bar.lane = lane;
  }
  return bars satisfies DayBar[];
}

/** Working-hours band of a grid: days of the week (Sunday 0) and minutes after midnight. */
export interface WorkingHours {
  days: readonly number[];
  start: number;
  end: number;
  /** Single days off, whatever their weekday. */
  daysOff?: ReadonlySet<string>;
}

export const weekdayOf = (day: CalendarDate) => (((dateOrdinal(day) + 4) % 7) + 7) % 7;

/** Minutes `[from, to)` of `day` outside working hours. */
export function offHours(day: CalendarDate, hours: WorkingHours | undefined): [number, number][] {
  if (!hours) return [];
  if (!hours.days.includes(weekdayOf(day)) || hours.daysOff?.has(day)) return [[0, 1440]];
  return (
    [
      [0, hours.start],
      [hours.end, 1440],
    ] as [number, number][]
  ).filter(([from, to]) => to > from);
}
