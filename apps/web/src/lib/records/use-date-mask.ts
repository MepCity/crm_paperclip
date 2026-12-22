"use client";

import { useMemo } from "react";
import { useFormat } from "@/lib/format-context";
import {
  calendarShapeToDisplayDate,
  displayDateToCalendarShape,
  displayDateToModelShape,
} from "./calendar-date";

/** The date entry mask in the signed-in user's date format. */
export function useDateMask() {
  const pattern = useFormat().datePattern;
  return useMemo(
    () => ({
      placeholder: (pattern ?? "dd.MM.yyyy").toUpperCase(),
      toModel: (typed: string) => displayDateToModelShape(typed, pattern),
      toDisplay: (day: string) => calendarShapeToDisplayDate(day, pattern),
      /** Filter panels keep their values as `DD.MM.YYYY`, whatever the screen shows. */
      toFilter(typed: string): string {
        const day = displayDateToCalendarShape(typed, pattern);
        return day ? calendarShapeToDisplayDate(day) : typed;
      },
      fromFilter(value: string): string {
        const day = displayDateToCalendarShape(value);
        return day ? calendarShapeToDisplayDate(day, pattern) : value;
      },
    }),
    [pattern],
  );
}
