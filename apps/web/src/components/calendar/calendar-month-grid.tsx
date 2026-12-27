/** biome-ignore-all lint/a11y/useSemanticElements: items are positioned over the days, which a table cannot hold; the divs carry the grid roles. */
/** biome-ignore-all lint/a11y/useFocusableInteractive: rows, headers and cells are reached through the buttons they contain. */
"use client";

import { useRef } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { addDays, monthDays } from "./calendar-date";
import { layoutDayBars } from "./calendar-interactions";
import type { CalendarGridEventProps } from "./calendar-time-grid";
import type { CalendarEvent } from "./layout-timed-events";
import { useGridPointer } from "./use-grid-pointer";

export interface CalendarMonthGridProps extends CalendarGridEventProps {
  date: string;
  events: readonly CalendarEvent[];
  weekStartsOn?: number;
  /** Lanes drawn per week before the rest is counted in "+N more". */
  maxVisibleEvents?: number;
  /** Short weekday names, Sunday first. */
  weekdayNames?: readonly string[];
  today?: string;
  /** A short text beside the number of a day, such as a holiday; the day shows as a day off. */
  dayNote?: (day: string) => string | undefined;
  /** "+N more" of a day: the caller lists that day's items. */
  onMoreClick?: (day: string, target: HTMLElement) => void;
}

type Gesture =
  | { type: "select"; cell: number; toCell: number; x: number; y: number; moved: boolean }
  | {
      type: "drag";
      event: CalendarEvent;
      target: HTMLElement;
      cell: number;
      toCell: number;
      x: number;
      y: number;
      moved: boolean;
    };

const ENTRY_HEIGHT = 18;
const ENTRY_GAP = 3;
const LANE_PITCH = ENTRY_HEIGHT + ENTRY_GAP;
const DAY_HEADER_OFFSET = 28;
const MORE_FOOTER_SPACE = 32;

export function CalendarMonthGrid({
  date,
  events,
  weekStartsOn = 0,
  maxVisibleEvents = 3,
  weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  today,
  dayNote,
  renderEvent,
  eventLabel,
  eventClassName,
  onEventClick,
  onMove,
  onSelect,
  onDayClick,
  onMoreClick,
}: CalendarMonthGridProps) {
  const t = useUiTranslations();
  if (!Number.isInteger(maxVisibleEvents) || maxVisibleEvents < 0)
    throw new RangeError("Invalid event limit");
  const weeks = monthDays(date, weekStartsOn);
  const cells = weeks.flat();
  const rows = useRef<(HTMLDivElement | null)[]>([]);

  /** Index of the day cell under a point; null before layout. */
  const cellAt = (x: number, y: number) => {
    const rects = rows.current.map((row) => row?.getBoundingClientRect());
    const first = rects[0];
    if (!first || first.width === 0) return null;
    let row = rects.findIndex((rect) => rect && y >= rect.top && y < rect.bottom);
    if (row === -1) row = y < first.top ? 0 : rects.length - 1;
    const rect = rects[row] ?? first;
    const column = Math.min(6, Math.max(0, Math.floor(((x - rect.left) / rect.width) * 7)));
    return row * 7 + column;
  };
  const pointer = useGridPointer<Gesture>({
    move(action, event) {
      const cell = cellAt(event.clientX, event.clientY);
      return cell === null ? action : { ...action, toCell: cell };
    },
    finish(action) {
      if (action.type === "select") {
        const low = cells[Math.min(action.cell, action.toCell)] ?? date;
        const high = cells[Math.max(action.cell, action.toCell)] ?? date;
        onSelect?.({ allDay: true, startDay: low, endDay: high });
      } else if (!action.moved) onEventClick?.(action.event, action.target);
      else if (action.toCell !== action.cell)
        onMove?.(action.event, { kind: "days", days: action.toCell - action.cell });
    },
  });
  const gesture = pointer.action;
  const dragging = gesture?.type === "drag" && gesture.moved ? gesture : null;
  const shift = dragging ? dragging.toCell - dragging.cell : 0;
  const shown = dragging
    ? events.map((event) =>
        event.id === dragging.event.id
          ? {
              ...event,
              start: `${addDays(event.start.slice(0, 10), shift)}${event.start.slice(10)}`,
              end: `${addDays(event.end.slice(0, 10), shift)}${event.end.slice(10)}`,
            }
          : event,
      )
    : events;
  const selected =
    gesture?.type === "select"
      ? [Math.min(gesture.cell, gesture.toCell), Math.max(gesture.cell, gesture.toCell)]
      : null;
  const label = (event: CalendarEvent) =>
    eventLabel?.(event) ??
    `${event.title}, ${event.start} to ${event.end}${event.allDay ? ", all day" : ""}`;

  return (
    <div
      role="grid"
      aria-label={t("modules.calendar.monthCalendar", { month: date.slice(0, 7) })}
      className="calendar-month-grid select-none bg-surface text-text"
    >
      <div
        role="row"
        className="calendar-day-header grid grid-cols-7 items-center border-b border-border"
      >
        {(weeks[0] ?? []).map((day, index) => (
          <span
            role="columnheader"
            key={day}
            data-weekend={[0, 6].includes((weekStartsOn + index) % 7) || undefined}
            className="calendar-weekday p-1 text-center text-sm font-semibold uppercase"
          >
            {weekdayNames[(weekStartsOn + index) % 7]}
          </span>
        ))}
      </div>
      {weeks.map((week, row) => {
        const bars = layoutDayBars(shown, week);
        const hidden = week.map(
          (_, column) =>
            bars.filter(
              (bar) =>
                bar.lane >= maxVisibleEvents &&
                bar.startColumn <= column &&
                bar.endColumn >= column,
            ).length,
        );
        return (
          <div
            role="row"
            key={week[0]}
            ref={(el) => {
              rows.current[row] = el;
            }}
            className="relative grid grid-cols-7 border-b border-border"
            style={{
              minHeight: `${DAY_HEADER_OFFSET + maxVisibleEvents * LANE_PITCH + MORE_FOOTER_SPACE}px`,
            }}
          >
            {week.map((day, column) => {
              const index = row * 7 + column;
              const note = dayNote?.(day);
              const outside = day.slice(0, 7) !== date.slice(0, 7);
              return (
                <div
                  role="gridcell"
                  key={day}
                  aria-label={day}
                  aria-selected={
                    selected
                      ? index >= (selected[0] ?? 0) && index <= (selected[1] ?? 0)
                      : undefined
                  }
                  data-outside-month={outside || undefined}
                  data-today={day === today || undefined}
                  className={`relative border-l border-border p-1 aria-selected:bg-primary-subtle ${note ? "calendar-off-hours" : ""}`}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || event.target !== event.currentTarget) return;
                    event.preventDefault();
                    pointer.start({
                      type: "select",
                      cell: index,
                      toCell: index,
                      x: event.clientX,
                      y: event.clientY,
                      moved: false,
                    });
                  }}
                >
                  <button
                    type="button"
                    className={`calendar-month-day ${day === today ? "calendar-month-today" : ""}`}
                    aria-label={t("modules.calendar.openDay", { day })}
                    onClick={() => onDayClick?.(day)}
                  >
                    {Number(day.slice(8))}
                  </button>
                  {note && (
                    <span
                      title={note}
                      className="pointer-events-none absolute right-1 left-8 truncate text-right text-xs text-text-muted"
                    >
                      {note}
                    </span>
                  )}
                  <button
                    type="button"
                    className="sr-only focus:not-sr-only"
                    aria-label={t("modules.calendar.createEventOnDay", { day })}
                    onClick={() => onSelect?.({ allDay: true, startDay: day, endDay: day })}
                  >
                    +
                  </button>
                  {(hidden[column] ?? 0) > 0 && (
                    <button
                      type="button"
                      className="calendar-month-more absolute inset-x-1 bottom-0.5 flex flex-col items-center justify-center leading-tight text-xs font-semibold text-primary hover:underline"
                      aria-label={t("modules.calendar.moreEventsOnDay", {
                        count: hidden[column] ?? 0,
                        day,
                      })}
                      onClick={(event) => onMoreClick?.(day, event.currentTarget)}
                    >
                      <span>
                        {t("modules.calendar.moreEvents", { count: hidden[column] ?? 0 })}
                      </span>
                      <Icons.chevronDown aria-hidden className="size-3" />
                    </button>
                  )}
                </div>
              );
            })}
            {bars.some((bar) => bar.lane < maxVisibleEvents) && (
              // A row may only hold cells. `contents` keeps the bars placed against the week.
              <div
                role="gridcell"
                aria-label={t("modules.calendar.weekEvents")}
                className="contents"
              >
                {bars
                  .filter((bar) => bar.lane < maxVisibleEvents)
                  .map((bar) => (
                    <button
                      type="button"
                      key={bar.event.id}
                      aria-label={label(bar.event)}
                      data-dragging={dragging?.event.id === bar.event.id || undefined}
                      className={`calendar-item calendar-month-item absolute z-10 flex items-center overflow-hidden rounded-sm px-1.5 text-left text-xs leading-none ${eventClassName?.(bar.event) ?? ""}`}
                      style={{
                        top: `${DAY_HEADER_OFFSET + bar.lane * LANE_PITCH}px`,
                        height: "var(--size-calendar-month-entry-height)",
                        left: `calc(${(bar.startColumn / 7) * 100}% + 2px)`,
                        width: `calc(${((bar.endColumn - bar.startColumn + 1) / 7) * 100}% - 4px)`,
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.stopPropagation();
                        event.preventDefault();
                        const cell =
                          cellAt(event.clientX, event.clientY) ?? row * 7 + bar.startColumn;
                        pointer.start({
                          type: "drag",
                          event: bar.event,
                          target: event.currentTarget,
                          cell,
                          toCell: cell,
                          x: event.clientX,
                          y: event.clientY,
                          moved: false,
                        });
                      }}
                      onClick={(event) => {
                        if (event.detail === 0) onEventClick?.(bar.event, event.currentTarget);
                      }}
                    >
                      {renderEvent?.(bar.event, { compact: true }) ?? bar.event.title}
                    </button>
                  ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
