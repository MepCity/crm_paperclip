"use client";

import { useState } from "react";
import { monthDays, weekDays } from "@/components/calendar/calendar-date";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { type CalendarView, shiftDate } from "./calendar-model";
import { useWeekdayNames } from "./work-week-fields";

/** The month names the reference uses in Turkish; some are written out. */
const TURKISH_MONTHS = "Oca Şub Mar Nis Mayıs Haz Temmuz Ağu Eyl Eki Kas Ara".split(" ");

export const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

/** A date with its day and month in bold, in the order of the reader's language. */
export function DateTitle({ day, options }: { day: string; options: Intl.DateTimeFormatOptions }) {
  const { language, locale } = useFormat();
  const parts = new Intl.DateTimeFormat(language ?? locale, {
    ...options,
    timeZone: "UTC",
  }).formatToParts(new Date(`${day}T12:00:00Z`));
  return parts.map(({ type, value }) =>
    type === "day" || type === "month" ? (
      <b key={type} className="font-bold">
        {value}
      </b>
    ) : (
      value
    ),
  );
}

/** One month of days to choose from. */
export function MonthPicker({
  shown,
  selected,
  today,
  weekStartsOn,
  markedDays,
  onShow,
  onSelect,
}: {
  /** A day of the month that is shown. */
  shown: string;
  selected: string;
  today: string;
  weekStartsOn: number;
  markedDays?: ReadonlySet<string>;
  onShow: (day: string) => void;
  onSelect: (day: string) => void;
}) {
  const t = useUiTranslations();
  const { language, locale } = useFormat();
  const names = useWeekdayNames();
  return (
    <>
      <div className="calendar-picker-heading flex items-center justify-between">
        <span className="calendar-picker-month">
          {new Date(`${shown}T12:00:00Z`).toLocaleDateString(language ?? locale, {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })}
        </span>
        <Button
          variant="ghost"
          className="calendar-picker-arrow text-inherit"
          aria-label={t("modules.calendar.previousMonth")}
          onPress={() => onShow(shiftDate(shown, "month", -1))}
        >
          ‹
        </Button>
        <Button
          variant="ghost"
          className="calendar-picker-arrow text-inherit"
          aria-label={t("modules.calendar.nextMonth")}
          onPress={() => onShow(shiftDate(shown, "month", 1))}
        >
          ›
        </Button>
      </div>
      <div className="calendar-picker-days grid grid-cols-7 text-center text-xs">
        {weekDays(shown, weekStartsOn).map((day) => (
          <span key={day} data-weekend={isWeekend(day) || undefined}>
            {names[new Date(`${day}T12:00:00Z`).getUTCDay()]}
          </span>
        ))}
        {monthDays(shown, weekStartsOn)
          .flat()
          .map((day) => (
            <Button
              key={day}
              variant="ghost"
              size="sm"
              data-weekend={isWeekend(day) || undefined}
              data-outside-month={day.slice(0, 7) !== shown.slice(0, 7) || undefined}
              data-has-events={markedDays?.has(day) || undefined}
              aria-current={day === today ? "date" : undefined}
              className={`calendar-picker-day text-inherit ${day === today ? "font-bold" : ""}`}
              aria-label={t("modules.calendar.selectDate", { date: day })}
              aria-pressed={day === selected}
              onPress={() => onSelect(day)}
            >
              {Number(day.slice(8))}
            </Button>
          ))}
      </div>
    </>
  );
}

/** The twelve months of a year. */
function YearPicker({ date, onSelect }: { date: string; onSelect: (day: string) => void }) {
  const t = useUiTranslations();
  const { language, locale } = useFormat();
  const [year, setYear] = useState(Number(date.slice(0, 4)));
  const name = language ?? locale;
  const months = name.startsWith("tr")
    ? TURKISH_MONTHS
    : Array.from({ length: 12 }, (_, month) =>
        new Date(Date.UTC(2000, month, 1)).toLocaleDateString(name, {
          month: "short",
          timeZone: "UTC",
        }),
      );
  const valid = year >= 1 && year <= 9999;
  return (
    <div className="w-64">
      <div className="mb-3 flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("modules.calendar.previousYear")}
          onPress={() => setYear(Math.max(1, year - 1))}
        >
          ‹
        </Button>
        <input
          type="text"
          inputMode="numeric"
          aria-label={t("modules.calendar.year")}
          className="h-8 w-20 flex-1 rounded-md border border-control-border bg-surface px-2 text-center text-sm text-text"
          value={year || ""}
          onChange={(event) =>
            setYear(Number(event.target.value.replace(/\D/g, "").slice(0, 4)) || 0)
          }
        />
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("modules.calendar.nextYear")}
          onPress={() => setYear(Math.min(9999, year + 1))}
        >
          ›
        </Button>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {months.map((label, index) => {
          const month = `${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;
          return (
            <Button
              key={label}
              variant={month === date.slice(0, 7) ? "primary" : "ghost"}
              size="sm"
              isDisabled={!valid}
              aria-pressed={month === date.slice(0, 7)}
              onPress={() => onSelect(`${month}-01`)}
            >
              {label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** The calendar sign before the date: months for the month view, days for the others. */
export function CalendarDatePicker({
  view,
  date,
  today,
  weekStartsOn,
  onSelect,
}: {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: number;
  onSelect: (day: string) => void;
}) {
  const t = useUiTranslations();
  const [isOpen, setOpen] = useState(false);
  const [shown, setShown] = useState(date);
  const choose = (day: string) => {
    setOpen(false);
    onSelect(day);
  };
  return (
    <PopoverTrigger
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (open) setShown(date);
        setOpen(open);
      }}
    >
      <Button
        variant="recordSelector"
        size="compact"
        className="calendar-date-button"
        aria-label={t("modules.calendar.calendarDate")}
      >
        <Icons.calendar aria-hidden className="size-4" />
      </Button>
      <Popover title={t("modules.calendar.calendarDate")} hideTitle placement="bottom start">
        {view === "month" ? (
          <YearPicker date={date} onSelect={choose} />
        ) : (
          <div className="calendar-day-picker">
            <MonthPicker
              shown={shown}
              selected={date}
              today={today}
              weekStartsOn={weekStartsOn}
              onShow={setShown}
              onSelect={choose}
            />
          </div>
        )}
      </Popover>
    </PopoverTrigger>
  );
}
