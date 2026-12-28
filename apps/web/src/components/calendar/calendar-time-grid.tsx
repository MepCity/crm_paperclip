/** biome-ignore-all lint/a11y/useSemanticElements: items are positioned over the days, which a table cannot hold; the divs carry the grid roles. */
/** biome-ignore-all lint/a11y/useFocusableInteractive: rows, headers and cells are reached through the buttons they contain. */
"use client";

import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { dateOrdinal, slotTime, type WallDateTime, wallMinute, weekDays } from "./calendar-date";
import {
  type CalendarMove,
  type CalendarSelection,
  CLICK_MINUTES,
  layoutDayBars,
  SNAP_MINUTES,
  shiftWall,
  snapMinute,
  type WorkingHours,
  wallAt,
  weekdayOf,
} from "./calendar-interactions";
import { type CalendarEvent, layoutTimedEvents } from "./layout-timed-events";
import { useGridPointer } from "./use-grid-pointer";

export interface CalendarGridEventProps {
  /** Content of an item; the title by default. */
  renderEvent?: (event: CalendarEvent, options: { compact: boolean }) => ReactNode;
  /** Accessible name of an item. */
  eventLabel?: (event: CalendarEvent) => string;
  eventClassName?: (event: CalendarEvent) => string;
  /** Opens an item; `target` anchors a popover. */
  onEventClick?: (event: CalendarEvent, target: HTMLElement) => void;
  /** A drag released an item somewhere else. The caller saves it, or refuses. */
  onMove?: (event: CalendarEvent, move: CalendarMove) => void;
  /**
   * A click or a drag over free time or days. `slot` is the pressed element when a single slot was
   * clicked, not dragged over; it anchors a menu.
   */
  onSelect?: (selection: CalendarSelection, slot?: HTMLElement) => void;
  onDayClick?: (day: string) => void;
}

export interface CalendarTimeGridProps extends CalendarGridEventProps {
  date: string;
  view: "day" | "week";
  events: readonly CalendarEvent[];
  weekStartsOn?: number;
  /** Caller-controlled wall time. Updating it moves the current-time line. */
  now?: WallDateTime;
  nowLabel?: string;
  workingHours?: WorkingHours;
  hourHeight?: number;
  dayLabel?: (date: string) => string;
  dayNote?: (date: string) => string | undefined;
  timeLabel?: (minute: number) => string;
  allDayLabel?: string;
  /** A summary over the day column, or over today's column in a week. */
  overdue?: ReactNode;
  /** Only timed items that may change length get a resize handle. */
  canResize?: (event: CalendarEvent) => boolean;
  /** Minute the schedule scrolls to when it opens. */
  scrollToMinute?: number;
}

type Action =
  | {
      type: "select";
      target: HTMLElement;
      day: number;
      minute: number;
      toDay: number;
      toMinute: number;
    }
  | { type: "select-days"; day: number; toDay: number }
  | {
      type: "drag";
      mode: "move" | "resize" | "days";
      event: CalendarEvent;
      target: HTMLElement;
      day: number;
      minute: number;
      toDay: number;
      toMinute: number;
    };
type Gesture = Action & { x: number; y: number; moved: boolean };

const DAY_MINUTES = 1440;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const HALF_HOURS = Array.from({ length: 48 }, (_, index) => index * 30);
const QUARTERS = Array.from({ length: 96 }, (_, index) => index / 4);

/** The full hour a click at `minute` after midnight of `day` falls in. */
function hourOf(day: string, minute: number): CalendarSelection {
  const start = Math.floor(minute / CLICK_MINUTES) * CLICK_MINUTES;
  return { allDay: false, start: wallAt(day, start), end: wallAt(day, start + CLICK_MINUTES) };
}

export function CalendarTimeGrid({
  date,
  view,
  events,
  weekStartsOn = 0,
  now,
  nowLabel,
  workingHours,
  hourHeight: customHourHeight,
  dayLabel,
  dayNote,
  timeLabel,
  allDayLabel,
  overdue,
  canResize,
  scrollToMinute,
  renderEvent,
  eventLabel,
  eventClassName,
  onEventClick,
  onMove,
  onSelect,
  onDayClick,
}: CalendarTimeGridProps) {
  const t = useUiTranslations();
  dateOrdinal(date);
  const days = view === "day" ? [date] : weekDays(date, weekStartsOn);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const [measuredHourHeight, setMeasuredHourHeight] = useState(74);
  const hourHeight = customHourHeight ?? measuredHourHeight;
  const height = 24 * hourHeight;

  /** The column under `x` (nearest at the edges) and the minute under `y`; null before layout. */
  const pointAt = (x: number, y: number) => {
    const rects = columns.current.slice(0, days.length).map((el) => el?.getBoundingClientRect());
    const first = rects[0];
    if (!first || first.height === 0) return null;
    let day = rects.findIndex((rect) => rect && x >= rect.left && x < rect.right);
    if (day === -1) day = x < first.left ? 0 : days.length - 1;
    const rect = rects[day] ?? first;
    const minute = Math.min(DAY_MINUTES, Math.max(0, ((y - rect.top) / rect.height) * DAY_MINUTES));
    return { day, minute };
  };

  const finishSelect = (action: Extract<Action, { type: "select" }>, moved: boolean) => {
    const from = action.day * DAY_MINUTES + action.minute;
    const to = action.toDay * DAY_MINUTES + action.toMinute;
    const origin = days[0] ?? date;
    if (!moved || Math.abs(to - from) < SNAP_MINUTES) {
      onSelect?.(hourOf(origin, from), action.target);
      return;
    }
    const low = Math.floor(Math.min(from, to) / SNAP_MINUTES) * SNAP_MINUTES;
    const high = Math.max(
      low + SNAP_MINUTES,
      Math.ceil(Math.max(from, to) / SNAP_MINUTES) * SNAP_MINUTES,
    );
    onSelect?.({ allDay: false, start: wallAt(origin, low), end: wallAt(origin, high) });
  };

  const moved = (action: Extract<Action, { type: "drag" }>): CalendarMove | null => {
    if (action.mode === "days") return { kind: "days", days: action.toDay - action.day };
    const delta =
      (action.toDay - action.day) * DAY_MINUTES + snapMinute(action.toMinute - action.minute);
    if (action.mode === "move")
      return { kind: "time", start: shiftWall(action.event.start, delta) };
    const shortest = shiftWall(action.event.start, SNAP_MINUTES);
    const end = shiftWall(action.event.end, delta);
    return { kind: "time", start: action.event.start, end: end > shortest ? end : shortest };
  };

  const pointer = useGridPointer<Gesture>({
    move(action, event) {
      const at = pointAt(event.clientX, event.clientY);
      if (!at) return action;
      if (action.type === "select-days") return { ...action, toDay: at.day };
      return { ...action, toDay: at.day, toMinute: at.minute };
    },
    finish(action) {
      if (action.type === "select") finishSelect(action, action.moved);
      else if (action.type === "select-days") {
        const low = Math.min(action.day, action.toDay);
        const high = Math.max(action.day, action.toDay);
        onSelect?.({ allDay: true, startDay: days[low] ?? date, endDay: days[high] ?? date });
      } else if (!action.moved) onEventClick?.(action.event, action.target);
      else {
        const move = moved(action);
        if (move && !(move.kind === "days" && move.days === 0)) onMove?.(action.event, move);
      }
    },
  });
  const gesture = pointer.action;

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || customHourHeight !== undefined) return;
    const value = Number.parseFloat(
      getComputedStyle(box).getPropertyValue("--size-calendar-hour-height"),
    );
    if (value > 0) setMeasuredHourHeight(value);
  }, [customHourHeight]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || scrollToMinute === undefined) return;
    box.scrollTop = Math.max(0, (scrollToMinute / DAY_MINUTES) * height);
  }, [scrollToMinute, height]);

  // A dragged item is drawn where it would land; the others stay where they are.
  const dragging = gesture?.type === "drag" && gesture.moved ? gesture : null;
  const preview = (() => {
    if (!dragging) return null;
    const move = moved(dragging);
    if (!move) return null;
    if (move.kind === "days")
      return {
        ...dragging.event,
        start: shiftWall(dragging.event.start, move.days * DAY_MINUTES),
        end: shiftWall(dragging.event.end, move.days * DAY_MINUTES),
      };
    const start = move.start;
    const end =
      move.end ??
      shiftWall(dragging.event.end, wallMinute(start) - wallMinute(dragging.event.start));
    return { ...dragging.event, start, end };
  })();
  const shown = preview
    ? events.map((event) => (event.id === preview.id ? preview : event))
    : events;
  const allDay = shown.filter((event) => event.allDay);
  const bars = layoutDayBars(allDay, days);
  const lanes = bars.reduce((count, bar) => Math.max(count, bar.lane + 1), 0);
  const layouts = days.map((day) => layoutTimedEvents(shown, day));

  const nowColumn = now ? days.indexOf(now.slice(0, 10)) : -1;
  const nowMinute =
    now && nowColumn >= 0 ? wallMinute(now) - dateOrdinal(now.slice(0, 10)) * DAY_MINUTES : -1;

  const label = (event: CalendarEvent) =>
    eventLabel?.(event) ??
    t("modules.calendar.gridEventLabel", {
      title: event.title,
      start: event.start,
      end: event.end,
      allDay: event.allDay ? "yes" : "no",
    });
  const startDrag = (
    mode: "move" | "resize" | "days",
    event: CalendarEvent,
    pointerEvent: React.PointerEvent<HTMLElement>,
    target: HTMLElement,
  ) => {
    if (pointerEvent.button !== 0) return;
    pointerEvent.stopPropagation();
    pointerEvent.preventDefault();
    const at = pointAt(pointerEvent.clientX, pointerEvent.clientY);
    const day = at?.day ?? 0;
    const minute = at?.minute ?? 0;
    pointer.start({
      type: "drag",
      mode,
      event,
      target,
      day,
      minute,
      toDay: day,
      toMinute: minute,
      x: pointerEvent.clientX,
      y: pointerEvent.clientY,
      moved: false,
    });
  };
  const keyOpen = (event: CalendarEvent) => (e: React.MouseEvent<HTMLButtonElement>) => {
    // Pointer presses are handled by the gesture; this is Enter or Space.
    if (e.detail === 0) onEventClick?.(event, e.currentTarget);
  };

  const selection = gesture?.type === "select" && gesture.moved ? gesture : null;
  const selectedDays =
    gesture?.type === "select-days"
      ? [Math.min(gesture.day, gesture.toDay), Math.max(gesture.day, gesture.toDay)]
      : null;
  const template = `var(--size-calendar-time-column) repeat(${days.length}, minmax(0, 1fr))`;
  const overdueColumn = view === "day" ? 2 : nowColumn + 2;
  const workingBand =
    workingHours &&
    days.some(
      (day) => workingHours.days.includes(weekdayOf(day)) && !workingHours.daysOff?.has(day),
    )
      ? workingHours
      : null;

  return (
    <div
      role="grid"
      aria-label={t(
        view === "day" ? "modules.calendar.dayCalendar" : "modules.calendar.weekCalendar",
        { date },
      )}
      className="calendar-time-grid select-none bg-surface text-text"
      data-view={view}
    >
      {view === "week" && (
        <div
          role="row"
          className="calendar-day-header calendar-time-heading grid border-b border-border"
          style={{ gridTemplateColumns: template }}
        >
          <span role="columnheader" className="sr-only">
            {t("modules.calendar.time")}
          </span>
          {days.map((day, index) => (
            <span
              role="columnheader"
              key={day}
              className="grid min-w-0 place-items-center border-l border-border"
              style={{ gridColumn: index + 2 }}
            >
              <button
                type="button"
                data-weekend={[0, 6].includes(weekdayOf(day)) || undefined}
                data-today={index === nowColumn || undefined}
                className="calendar-weekday max-w-full truncate rounded px-2 py-1 text-sm hover:bg-bg"
                onClick={() => onDayClick?.(day)}
                aria-label={t("modules.calendar.openDay", { day })}
                title={dayNote?.(day)}
              >
                {dayLabel?.(day) ?? day}
              </button>
            </span>
          ))}
        </div>
      )}
      <div
        role="row"
        className="calendar-time-heading calendar-overdue-row grid"
        style={{ gridTemplateColumns: template }}
      >
        {view === "day" && (
          <span role="columnheader" className="sr-only">
            {t("modules.calendar.time")}
          </span>
        )}
        <div role="rowheader" className="relative">
          {view === "day" && (
            <button
              type="button"
              className="sr-only focus:not-sr-only focus:absolute focus:z-10"
              aria-label={t("modules.calendar.openDay", { day: date })}
              title={dayNote?.(date)}
              onClick={() => onDayClick?.(date)}
            >
              {dayLabel?.(date) ?? date}
            </button>
          )}
          <span className="calendar-all-day-label">
            {allDayLabel ?? t("modules.calendar.allDay")}
          </span>
        </div>
        {overdue && overdueColumn > 1 && (
          <div
            role="gridcell"
            className="calendar-overdue-cell"
            style={{ gridColumn: overdueColumn }}
          >
            {overdue}
          </div>
        )}
      </div>
      <div
        role="row"
        className="calendar-all-day grid border-b border-border"
        style={{ gridTemplateColumns: template }}
      >
        <span role="rowheader" aria-label={t("modules.calendar.allDay")} />
        <div className="calendar-all-day-row" style={{ gridColumn: `2 / span ${days.length}` }}>
          <div className="relative" style={{ height: `${Math.max(1, lanes) * 1.5 + 0.5}rem` }}>
            <div
              className="absolute inset-0 grid"
              style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
            >
              {days.map((day, index) => (
                <div
                  role="gridcell"
                  key={day}
                  aria-label={t("modules.calendar.allDayOn", { day })}
                  aria-selected={
                    selectedDays
                      ? index >= (selectedDays[0] ?? 0) && index <= (selectedDays[1] ?? 0)
                      : undefined
                  }
                  className="border-l border-border aria-selected:bg-primary-subtle"
                  onPointerDown={(event) => {
                    if (event.button !== 0 || event.target !== event.currentTarget) return;
                    event.preventDefault();
                    pointer.start({
                      type: "select-days",
                      day: index,
                      toDay: index,
                      x: event.clientX,
                      y: event.clientY,
                      moved: false,
                    });
                  }}
                >
                  <button
                    type="button"
                    className="sr-only focus:not-sr-only"
                    aria-label={t("modules.calendar.createAllDayOn", { day })}
                    onClick={() => onSelect?.({ allDay: true, startDay: day, endDay: day })}
                  >
                    +
                  </button>
                </div>
              ))}
            </div>
            {bars.length > 0 && (
              // A row may only hold cells. `contents` keeps the bars placed against the days.
              <div
                role="gridcell"
                aria-label={allDayLabel ?? t("modules.calendar.allDay")}
                className="contents"
              >
                {bars.map((bar) => (
                  <button
                    type="button"
                    key={bar.event.id}
                    aria-label={label(bar.event)}
                    data-dragging={preview?.id === bar.event.id || undefined}
                    className={`calendar-item absolute truncate rounded-sm px-1 text-left text-xs ${eventClassName?.(bar.event) ?? ""}`}
                    style={{
                      top: `${bar.lane * 1.5 + 0.25}rem`,
                      height: "1.25rem",
                      left: `calc(${(bar.startColumn / days.length) * 100}% + 2px)`,
                      width: `calc(${((bar.endColumn - bar.startColumn + 1) / days.length) * 100}% - 4px)`,
                    }}
                    onPointerDown={(event) =>
                      startDrag("days", bar.event, event, event.currentTarget)
                    }
                    onClick={keyOpen(bar.event)}
                  >
                    {renderEvent?.(bar.event, { compact: true }) ?? bar.event.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div ref={scroller} className="calendar-time-scroll">
        <div role="row" className="relative grid" style={{ gridTemplateColumns: template, height }}>
          <div role="rowheader" className="calendar-hour-gutter relative text-text-muted">
            {HOURS.map((hour) => (
              <span
                key={hour}
                className="calendar-hour-label absolute"
                style={{ top: hour * hourHeight }}
              >
                {timeLabel?.(hour * 60) ?? slotTime(date, hour * 60).slice(11)}
              </span>
            ))}
            {QUARTERS.map((hour) => (
              <span
                key={hour}
                aria-hidden
                className="calendar-hour-tick"
                style={{ top: hour * hourHeight }}
              />
            ))}
            {workingBand && (
              <span
                aria-hidden
                data-working-hours
                className="calendar-working-hours"
                style={{
                  top: (workingBand.start / 60) * hourHeight,
                  height: ((workingBand.end - workingBand.start) / 60) * hourHeight,
                }}
              />
            )}
            {nowMinute >= 0 && nowLabel && (
              <span
                className="calendar-now-label absolute right-0 z-30 -translate-y-1/2 rounded px-1 text-danger-text"
                style={{ top: (nowMinute / DAY_MINUTES) * height }}
              >
                {nowLabel}
              </span>
            )}
          </div>
          {days.map((day, dayIndex) => {
            const items = layouts[dayIndex] ?? [];
            const selected =
              selection &&
              (() => {
                const from = selection.day * DAY_MINUTES + selection.minute;
                const to = selection.toDay * DAY_MINUTES + selection.toMinute;
                const low = Math.min(from, to) - dayIndex * DAY_MINUTES;
                const high = Math.max(from, to) - dayIndex * DAY_MINUTES;
                const top = Math.max(0, Math.floor(low / SNAP_MINUTES) * SNAP_MINUTES);
                const bottom = Math.min(DAY_MINUTES, Math.ceil(high / SNAP_MINUTES) * SNAP_MINUTES);
                return bottom > top ? { top, bottom } : null;
              })();
            return (
              <div
                role="gridcell"
                key={day}
                aria-label={day}
                ref={(el) => {
                  columns.current[dayIndex] = el;
                }}
                className="relative border-l border-border"
              >
                {HOURS.map((hour) => (
                  <span
                    key={hour}
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 border-t border-border"
                    style={{ top: hour * hourHeight }}
                  />
                ))}
                {HALF_HOURS.map((minute) => {
                  return (
                    <button
                      type="button"
                      key={minute}
                      aria-label={t("modules.calendar.createEventAt", {
                        time: slotTime(day, minute),
                      })}
                      className="absolute inset-x-0 hover:bg-primary-subtle/40 focus-visible:bg-primary-subtle"
                      style={{ top: (minute / DAY_MINUTES) * height, height: height / 48 }}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        const at = pointAt(event.clientX, event.clientY);
                        const start = at && at.day === dayIndex ? at.minute : minute;
                        pointer.start({
                          type: "select",
                          target: event.currentTarget,
                          day: dayIndex,
                          minute: start,
                          toDay: dayIndex,
                          toMinute: start,
                          x: event.clientX,
                          y: event.clientY,
                          moved: false,
                        });
                      }}
                      onClick={(event) => {
                        if (event.detail !== 0) return;
                        onSelect?.(hourOf(day, minute), event.currentTarget);
                      }}
                    />
                  );
                })}
                {selected && (
                  <span
                    aria-hidden
                    data-selection
                    className="pointer-events-none absolute inset-x-1 z-10 rounded bg-primary-subtle opacity-80"
                    style={{
                      top: (selected.top / DAY_MINUTES) * height,
                      height: ((selected.bottom - selected.top) / DAY_MINUTES) * height,
                    }}
                  />
                )}
                {items.map((item) => {
                  const compact = (item.endMinute - item.startMinute) / 60 < 0.75;
                  return (
                    <button
                      type="button"
                      key={item.event.id}
                      aria-label={label(item.event)}
                      data-dragging={preview?.id === item.event.id || undefined}
                      className={`calendar-item absolute z-20 overflow-hidden rounded-sm px-1 text-left text-xs ${eventClassName?.(item.event) ?? ""}`}
                      style={{
                        top: (item.startMinute / DAY_MINUTES) * height,
                        height: Math.max(
                          ((item.endMinute - item.startMinute) / DAY_MINUTES) * height,
                          14,
                        ),
                        left: `calc(${item.columnIndex * item.width * 100}% + 1px)`,
                        width: `calc(${item.width * 100}% - 3px)`,
                      }}
                      onPointerDown={(event) =>
                        startDrag("move", item.event, event, event.currentTarget)
                      }
                      onClick={keyOpen(item.event)}
                    >
                      {renderEvent?.(item.event, { compact }) ?? item.event.title}
                      {canResize?.(item.event) && item.event.end.slice(0, 10) === day && (
                        <span
                          aria-hidden
                          data-resize-handle
                          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
                          onPointerDown={(event) =>
                            startDrag(
                              "resize",
                              item.event,
                              event,
                              event.currentTarget.parentElement ?? event.currentTarget,
                            )
                          }
                        />
                      )}
                    </button>
                  );
                })}
                {dayIndex === nowColumn && nowMinute >= 0 && (
                  <span
                    role="img"
                    aria-label={t("modules.calendar.currentTime", { time: now ?? "" })}
                    className="calendar-now-line pointer-events-none absolute inset-x-0 z-30"
                    style={{ top: (nowMinute / DAY_MINUTES) * height }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
