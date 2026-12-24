"use client";

import { useMemo } from "react";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { WorkWeek } from "./calendar-model";

/** The short names the reference uses in Turkish, Sunday first. */
const TURKISH_DAYS = ["Pzr", "Pts", "Sal", "Çrş", "Prş", "Cum", "Cts"] as const;

/** Short weekday names in the reader's language, Sunday first. */
export function useWeekdayNames(): readonly string[] {
  const { language, locale } = useFormat();
  return useMemo(() => {
    if ((language ?? locale).startsWith("tr")) return TURKISH_DAYS;
    const format = new Intl.DateTimeFormat(language ?? locale, {
      weekday: "short",
      timeZone: "UTC",
    });
    return [4, 5, 6, 7, 8, 9, 10].map((day) => format.format(new Date(Date.UTC(1970, 0, day))));
  }, [language, locale]);
}

type WorkTimes = Pick<WorkWeek, "workDays" | "workStart" | "workEnd">;
/** Monday first, as weeks are listed in the settings. */
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const isWorkWeek = ({ workDays, workStart, workEnd }: WorkTimes) =>
  workDays.length > 0 && workEnd > workStart;

/** Week start, working days and working hours, as the calendar and the company settings edit them. */
export function WorkWeekFields<T extends WorkWeek>({
  value,
  onChange,
}: {
  value: T;
  onChange: (value: T) => void;
}) {
  const t = useUiTranslations();
  const names = useWeekdayNames();
  return (
    <>
      <label className="flex flex-col gap-1 text-sm">
        {t("modules.calendar.weekStart")}
        <select
          className="rounded border border-border bg-surface px-2 py-1"
          value={value.weekStartsOn}
          onChange={(event) => onChange({ ...value, weekStartsOn: Number(event.target.value) })}
        >
          {DAY_ORDER.map((day) => (
            <option key={day} value={day}>
              {names[day]}
            </option>
          ))}
        </select>
      </label>
      <WorkTimesFields value={value} onChange={onChange} />
    </>
  );
}

/** Working days and hours alone, as a shift has them. */
export function WorkTimesFields<T extends WorkTimes>({
  value,
  onChange,
}: {
  value: T;
  onChange: (value: T) => void;
}) {
  const t = useUiTranslations();
  const names = useWeekdayNames();
  // A time field cannot show 24:00, the end of a day that never closes.
  const end = (time: string) => (time === "00:00" ? "24:00" : time);
  return (
    <>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1">{t("modules.calendar.workingDays")}</legend>
        {DAY_ORDER.map((day) => (
          <label key={day} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={value.workDays.includes(day)}
              onChange={(event) =>
                onChange({
                  ...value,
                  workDays: event.target.checked
                    ? [...value.workDays, day].sort()
                    : value.workDays.filter((other) => other !== day),
                })
              }
            />
            {names[day]}
          </label>
        ))}
      </fieldset>
      <div className="flex gap-4">
        <TextField
          label={t("modules.calendar.workStart")}
          type="time"
          value={value.workStart}
          onChange={(workStart) => onChange({ ...value, workStart })}
        />
        <TextField
          label={t("modules.calendar.workEnd")}
          type="time"
          value={value.workEnd === "24:00" ? "00:00" : value.workEnd}
          onChange={(workEnd) => onChange({ ...value, workEnd: end(workEnd) })}
        />
      </div>
    </>
  );
}
