import { addDays } from "./zone";

/** Three periods a quarter; the numbers are their weeks. */
export const QUARTER_FORMATS = ["4-4-5", "4-5-4", "5-4-4"] as const;
/** Thirteen periods of four weeks a year; the numbers are the periods of each quarter. */
export const YEAR_FORMATS = ["3-3-3-4", "3-3-4-3", "3-4-3-3", "4-3-3-3"] as const;
export const FISCAL_FORMATS = [...QUARTER_FORMATS, ...YEAR_FORMATS] as const;
export type FiscalFormat = (typeof FISCAL_FORMATS)[number];

/** A year that touches two calendar years is named after the one it starts or ends in. */
export type FiscalYearName = "start" | "end";
export interface SurplusWeek {
  /** `FiscalYear.year` of the longer year. */
  year: number;
  /** The period, counted within the year, that gets a week more. */
  period: number;
}
export interface StandardFiscalYear {
  kind: "standard";
  /** 1–12 */
  startMonth: number;
  yearName: FiscalYearName;
}
export interface CustomFiscalYear {
  kind: "custom";
  format: FiscalFormat;
  startMonth: number;
  startDay: number;
  /** The calendar year in which a year began on the start date; the others follow by weeks. */
  anchorYear: number;
  yearName: FiscalYearName;
  periodNumbers: "year" | "quarter";
  surplusWeeks: readonly SurplusWeek[];
}
export type FiscalYearSettings = StandardFiscalYear | CustomFiscalYear;

/** What an administrator chooses; the first year of a custom calendar follows from it. */
export type FiscalYearInput = StandardFiscalYear | Omit<CustomFiscalYear, "anchorYear">;

/** Used until an organization chooses its own. */
export const CALENDAR_FISCAL_YEAR: StandardFiscalYear = {
  kind: "standard",
  startMonth: 1,
  yearName: "start",
};

export type FiscalUnit = "period" | "quarter" | "year";
export interface FiscalSpan {
  unit: FiscalUnit;
  /** Counts the years; the shown number is `fiscalYearNumber`. */
  year: number;
  /** From 1 within the year; always 1 for a whole year. */
  number: number;
  /** First and last calendar day. */
  from: string;
  to: string;
}
export interface FiscalQuarter extends FiscalSpan {
  periods: readonly FiscalSpan[];
}
export interface FiscalYear extends FiscalSpan {
  quarters: readonly FiscalQuarter[];
}

const isoDay = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const yearFormat = (format: FiscalFormat) => (YEAR_FORMATS as readonly string[]).includes(format);

/** Periods of each quarter. */
export function periodsPerQuarter(settings: FiscalYearSettings): readonly number[] {
  return settings.kind === "custom" && yearFormat(settings.format)
    ? settings.format.split("-").map(Number)
    : [3, 3, 3, 3];
}
export const periodsPerYear = (settings: FiscalYearSettings): number =>
  periodsPerQuarter(settings).reduce((sum, count) => sum + count, 0);

/** Weeks of each period of a custom year. */
function weeksOf(settings: CustomFiscalYear, year: number): number[] {
  const parts = settings.format.split("-").map(Number);
  const weeks = yearFormat(settings.format)
    ? Array.from({ length: 13 }, () => 4)
    : [...parts, ...parts, ...parts, ...parts];
  for (const extra of settings.surplusWeeks)
    if (extra.year === year && weeks[extra.period - 1] !== undefined)
      weeks[extra.period - 1] = (weeks[extra.period - 1] as number) + 1;
  return weeks;
}

function yearStart(settings: FiscalYearSettings, year: number): string {
  if (settings.kind === "standard") return isoDay(year, settings.startMonth, 1);
  const { anchorYear, startMonth, startDay, surplusWeeks } = settings;
  const [low, high] = year < anchorYear ? [year, anchorYear] : [anchorYear, year];
  const extra = surplusWeeks.filter((week) => week.year >= low && week.year < high).length;
  const days = 364 * (high - low) + 7 * extra;
  return addDays(isoDay(anchorYear, startMonth, startDay), year < anchorYear ? -days : days);
}

const known = new WeakMap<FiscalYearSettings, Map<number, FiscalYear>>();

/** The days of one fiscal year with its quarters and periods. */
export function fiscalYear(settings: FiscalYearSettings, year: number): FiscalYear {
  const years = known.get(settings) ?? new Map<number, FiscalYear>();
  known.set(settings, years);
  const found = years.get(year);
  if (found) return found;
  const start = yearStart(settings, year);
  const weeks = settings.kind === "custom" ? weeksOf(settings, year) : null;
  const starts = [start];
  for (let index = 1; index <= periodsPerYear(settings); index++)
    starts.push(
      weeks
        ? addDays(starts[index - 1] as string, 7 * (weeks[index - 1] as number))
        : isoDay(year, (settings as StandardFiscalYear).startMonth + index, 1),
    );
  const span = (unit: FiscalUnit, number: number, from: number, count: number): FiscalSpan => ({
    unit,
    year,
    number,
    from: starts[from] as string,
    to: addDays(starts[from + count] as string, -1),
  });
  let first = 0;
  const quarters = periodsPerQuarter(settings).map((count, index): FiscalQuarter => {
    const periods = Array.from({ length: count }, (_, at) =>
      span("period", first + at + 1, first + at, 1),
    );
    const quarter = { ...span("quarter", index + 1, first, count), periods };
    first += count;
    return quarter;
  });
  const value = { ...span("year", 1, 0, starts.length - 1), quarters };
  years.set(year, value);
  return value;
}

export function fiscalSpan(
  settings: FiscalYearSettings,
  unit: FiscalUnit,
  year: number,
  number: number,
): FiscalSpan {
  const whole = fiscalYear(settings, year);
  const spans =
    unit === "year"
      ? [whole]
      : unit === "quarter"
        ? whole.quarters
        : whole.quarters.flatMap((quarter) => quarter.periods);
  const found = spans[number - 1];
  if (!found) throw new RangeError("No such fiscal period");
  return found;
}

/** The fiscal year, quarter or period a calendar day belongs to. */
export function fiscalSpanOf(
  settings: FiscalYearSettings,
  unit: FiscalUnit,
  day: string,
): FiscalSpan {
  let year =
    settings.kind === "standard"
      ? Number(day.slice(0, 4))
      : settings.anchorYear +
        Math.floor(daysBetween(yearStart(settings, settings.anchorYear), day) / 364);
  while (fiscalYear(settings, year).from > day) year -= 1;
  while (fiscalYear(settings, year).to < day) year += 1;
  const whole = fiscalYear(settings, year);
  if (unit === "year") return whole;
  const quarter = whole.quarters.find((item) => item.to >= day) as FiscalQuarter;
  return unit === "quarter"
    ? quarter
    : (quarter.periods.find((item) => item.to >= day) as FiscalSpan);
}

/**
 * First day of the fiscal week a day belongs to. The years of a custom calendar are made of whole
 * weeks and count them from their first day; those of a standard one keep the calendar weeks,
 * from Monday, so that no year ends with a week of a day or two.
 */
export function fiscalWeekStart(settings: FiscalYearSettings, day: string): string {
  if (settings.kind === "standard") return addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
  return addDays(day, -(daysBetween(fiscalSpanOf(settings, "year", day).from, day) % 7));
}

const perYear = (settings: FiscalYearSettings, unit: FiscalUnit) =>
  unit === "year" ? 1 : unit === "quarter" ? 4 : periodsPerYear(settings);

/** Position of a span in the row of all spans of its unit: neighbours differ by one. */
export const fiscalIndex = (
  settings: FiscalYearSettings,
  { unit, year, number }: Pick<FiscalSpan, "unit" | "year" | "number">,
): number => year * perYear(settings, unit) + number - 1;

/** The span `count` places later, or earlier for a negative count. */
export function shiftFiscalSpan(
  settings: FiscalYearSettings,
  span: Pick<FiscalSpan, "unit" | "year" | "number">,
  count: number,
): FiscalSpan {
  const size = perYear(settings, span.unit);
  const index = fiscalIndex(settings, span) + count;
  const year = Math.floor(index / size);
  return fiscalSpan(settings, span.unit, year, index - year * size + 1);
}

/** Whether years touch two calendar years, so that their name is a choice. */
export const namesYears = (settings: FiscalYearSettings): boolean =>
  settings.startMonth !== 1 || (settings.kind === "custom" && settings.startDay !== 1);

/** The number a fiscal year is shown with. */
export const fiscalYearNumber = (settings: FiscalYearSettings, year: number): number =>
  settings.yearName === "end" && namesYears(settings) ? year + 1 : year;

/** Whether fiscal years, quarters and periods are the ones of the calendar. */
export const isCalendarFiscalYear = (settings: FiscalYearSettings): boolean =>
  settings.kind === "standard" && settings.startMonth === 1;

/** Quarter of a period and its number there. */
export function quarterOfPeriod(
  settings: FiscalYearSettings,
  number: number,
): { quarter: number; number: number } {
  let left = number;
  for (const [index, count] of periodsPerQuarter(settings).entries()) {
    if (left <= count) return { quarter: index + 1, number: left };
    left -= count;
  }
  throw new RangeError("No such fiscal period");
}

/** Days a month has in every year. */
export const daysInMonth = (month: number): number =>
  new Date(Date.UTC(2026, month, 0)).getUTCDate();

/**
 * A chosen fiscal year as it applies from `today`: a custom calendar begins on the latest start
 * date that has come, and keeps its first year for as long as the start date stays.
 */
export function anchoredFiscalYear(
  input: FiscalYearInput,
  before: FiscalYearSettings,
  today: string,
): FiscalYearSettings {
  if (input.kind === "standard")
    return { ...input, yearName: namesYears(input) ? input.yearName : "start" };
  const kept =
    before.kind === "custom" &&
    before.startMonth === input.startMonth &&
    before.startDay === input.startDay;
  const thisYear = Number(today.slice(0, 4));
  const started = isoDay(thisYear, input.startMonth, input.startDay) <= today;
  const settings: CustomFiscalYear = {
    ...input,
    anchorYear: kept ? before.anchorYear : started ? thisYear : thisYear - 1,
    surplusWeeks: [...input.surplusWeeks].sort((a, b) => a.year - b.year),
  };
  return namesYears(settings) ? settings : { ...settings, yearName: "start" };
}
