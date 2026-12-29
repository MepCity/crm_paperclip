import {
  isRecordDay,
  startOfZonedDay,
  wallClockAsUtc,
  wallClockToInstant,
  zonedDateTime,
} from "../../format";
import { foldCase } from "../../text";
import { Fraction, quick, roundAmountUp } from "../decimal";

/** A day is a `YYYY-MM-DD` text and a moment a number of milliseconds while a formula runs. */
export type FormulaType = "number" | "string" | "boolean" | "date" | "datetime";
/** Calculations hand on exact numbers; a function takes the nearest plain one. */
export type FormulaValue = number | Fraction | string | boolean;

export interface FormulaScope {
  now: number;
  /** Zone of the organization: a formula has one result for every reader. */
  timeZone: string;
  /** Work left for this record; long texts cost more. */
  budget: number;
}
/** Longest text a formula may build. */
export const MAX_FORMULA_TEXT = 32_000;

/** `moment` takes a day or a moment and gets the moment; `same` takes the type of the others. */
type Parameter = FormulaType | "moment" | "same" | "any";
export interface FormulaFunction {
  name: string;
  /** What a person types, for the list of functions. */
  usage: string;
  takes: readonly Parameter[];
  /** How many of `takes` can be left out at the end. */
  optional?: number;
  /** Any number of further values of the last kind. */
  more?: true;
  /** Position of a unit, which has to be written out, and its choices. */
  unit?: { at: number; of: readonly string[] };
  gives: FormulaType | "same" | ((types: readonly FormulaType[], unit: string) => FormulaType);
  /** Null is an empty result. Values are never empty here. */
  run(
    values: readonly FormulaValue[],
    scope: FormulaScope,
    types: readonly FormulaType[],
  ): FormulaValue | null;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const MONTHS: Readonly<Record<string, number>> = { YEAR: 12, MONTH: 1 };
const FIXED: Readonly<Record<string, number>> = { DAY, HOUR, MINUTE };
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (value: number) => String(value).padStart(2, "0");
const num = (value: FormulaValue | undefined) =>
  value instanceof Fraction ? value.toNumber() : (value as number);
const str = (value: FormulaValue | undefined) => value as string;
const wallOf = (value: FormulaValue | undefined, { timeZone }: FormulaScope) =>
  new Date(wallClockAsUtc(num(value), timeZone));

/** Same day of another month, or its last day when that month is shorter. */
function addMonths(wall: number, months: number): number {
  const from = new Date(wall);
  const to = new Date(wall);
  to.setUTCDate(1);
  to.setUTCMonth(from.getUTCMonth() + months);
  const last = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 0)).getUTCDate();
  to.setUTCDate(Math.min(from.getUTCDate(), last));
  return to.getTime();
}

function shifted(
  values: readonly FormulaValue[],
  scope: FormulaScope,
  types: readonly FormulaType[],
  direction: 1 | -1,
): FormulaValue | null {
  const [at, amount, unitText] = values;
  const unit = str(unitText).toUpperCase();
  const count = whole(amount) * direction;
  if (Math.abs(count) > 1e9) return null;
  const wall = wallClockAsUtc(num(at), scope.timeZone);
  const months = MONTHS[unit];
  const step = FIXED[unit] ?? DAY;
  // Hours and minutes pass on the clock of the world; days, months and years on the calendar.
  const next =
    step < DAY && months === undefined
      ? num(at) + count * step
      : wallClockToInstant(
          months === undefined ? wall + count * DAY : addMonths(wall, count * months),
          scope.timeZone,
        );
  if (!Number.isFinite(next)) return null;
  return types[0] === "date" && (months !== undefined || step === DAY)
    ? zonedDateTime(next, scope.timeZone).date
    : next;
}

function between(values: readonly FormulaValue[], scope: FormulaScope): number {
  const [from, to] = [num(values[0]), num(values[1])];
  const unit = str(values[2]).toLowerCase();
  if (unit === "hours") return Math.trunc((to - from) / HOUR);
  if (unit === "minutes") return Math.trunc((to - from) / MINUTE);
  const a = wallClockAsUtc(from, scope.timeZone);
  const b = wallClockAsUtc(to, scope.timeZone);
  if (unit === "days") return Math.trunc((b - a) / DAY);
  if (unit === "weeks") return Math.trunc((b - a) / (7 * DAY));
  const [first, last] = [new Date(Math.min(a, b)), new Date(Math.max(a, b))];
  let months =
    (last.getUTCFullYear() - first.getUTCFullYear()) * 12 +
    last.getUTCMonth() -
    first.getUTCMonth();
  if (addMonths(first.getTime(), months) > last.getTime()) months--;
  return (unit === "years" ? Math.trunc(months / 12) : months) * (b < a ? -1 : 1) || 0;
}

function newDate(values: readonly FormulaValue[], { timeZone }: FormulaScope): number | null {
  const [year, month, day, hour, minute] = values.map(num);
  if (year === undefined || month === undefined || day === undefined) return null;
  const date = `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
  if (!isRecordDay(date)) return null;
  const half = str(values[5]).toUpperCase();
  if (hour === undefined || minute === undefined || !(minute >= 0 && minute < 60)) return null;
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23) return null;
  // 12 AM is midnight; an hour after noon counts as it stands, as in the reference.
  const clock = hour > 12 ? hour : (hour % 12) + (half === "PM" ? 12 : 0);
  return wallClockToInstant(Date.parse(`${date}T${pad(clock)}:${pad(minute)}:00.000Z`), timeZone);
}

/** Text of a value inside a text: a plain number, and days and moments in ISO order. */
function textOf(value: FormulaValue, type: FormulaType | undefined, { timeZone }: FormulaScope) {
  if (type !== "datetime") return String(value instanceof Fraction ? num(value) : value);
  const { date, time } = zonedDateTime(num(value), timeZone);
  return `${date} ${time}`;
}

function nth(text: string, part: string, count: number): number {
  if (!part || count < 1) return 0;
  let at = -1;
  for (let found = 0; found < count; found++) {
    at = text.indexOf(part, at + 1);
    if (at < 0) return 0;
  }
  return at + 1;
}

type Run = FormulaFunction["run"];
const text =
  (work: (...texts: string[]) => FormulaValue | null): Run =>
  (values) =>
    work(...(values as string[]));
const part =
  (work: (wall: Date) => FormulaValue | null): Run =>
  (values, scope) =>
    work(wallOf(values[0], scope));
const exact = (value: FormulaValue | undefined) => value as number | Fraction;
/** Below zero, zero or above it; the nearest plain number of a tiny one could be zero. */
const signOf = (value: FormulaValue | undefined) =>
  value instanceof Fraction ? value.compare(0) : num(value);
const negated = (value: number | Fraction) =>
  value instanceof Fraction ? value.times(-1) : -value || 0;
const floor = (value: number | Fraction) =>
  value instanceof Fraction ? value.floor() : Math.floor(value);
const ceil = (value: number | Fraction) => negated(floor(negated(value)));
/** Towards zero, for places and counts that are whole. */
const whole = (value: FormulaValue | undefined) =>
  num((signOf(value) < 0 ? ceil : floor)(exact(value)));
/** The one of all values that comes first in `direction`; it stays as exact as it was. */
const furthest =
  (direction: 1 | -1): Run =>
  (values) =>
    values.map(exact).reduce((best, value) => {
      const order =
        best instanceof Fraction || value instanceof Fraction
          ? Fraction.of(value).compare(best)
          : value - best;
      return order * direction > 0 ? value : best;
    });
/** A calculation of two numbers: plain where that is exact. */
const exactly =
  (
    plain: (a: number, b: number) => number | undefined,
    work: (a: Fraction, b: number | Fraction) => number | Fraction | null,
  ): Run =>
  ([left, right]) => {
    const [a, b] = [exact(left), exact(right)];
    if (typeof a === "number" && typeof b === "number") {
      const result = plain(a, b);
      if (result !== undefined) return result;
    }
    return work(Fraction.of(a), b);
  };
const times = exactly(quick.times, (a, b) => a.times(b));
const compared =
  (holds: (order: number) => boolean): Run =>
  ([left, right]) => {
    if (left instanceof Fraction || right instanceof Fraction)
      return holds(Fraction.of(exact(left)).compare(exact(right)));
    return holds(left === right ? 0 : (left as number) < (right as number) ? -1 : 1);
  };

const list: FormulaFunction[] = [
  ...(
    [
      ["Abs", ([value]) => (signOf(value) < 0 ? negated(exact(value)) : exact(value))],
      ["Ceil", ([value]) => ceil(exact(value))],
      ["Floor", ([value]) => floor(exact(value))],
      // These have no last decimal, whatever they are given.
      ["Naturallog", ([value]) => Math.log(num(value))],
      ["Base10log", ([value]) => Math.log10(num(value))],
      ["Sqrt", ([value]) => Math.sqrt(num(value))],
    ] as [string, Run][]
  ).map(
    ([name, run]): FormulaFunction => ({
      ...{ name, usage: `${name}(number)`, takes: ["number"], gives: "number" },
      run,
    }),
  ),
  {
    ...{ name: "Max", usage: "Max(number, number, ...)", takes: ["number"], more: true },
    ...{ gives: "number", run: furthest(1) },
  },
  {
    ...{ name: "Min", usage: "Min(number, number, ...)", takes: ["number"], more: true },
    ...{ gives: "number", run: furthest(-1) },
  },
  {
    ...{ name: "Round", usage: "Round(number, decimals)", takes: ["number", "number"] },
    ...{
      optional: 1,
      gives: "number",
      // Halves go up, as in the reference: `Round(-3.5)` is -3.
      run: ([value, digits]) => {
        const places = digits === undefined ? 0 : num(digits);
        return Number.isInteger(places) && places >= 0 && places <= 9
          ? roundAmountUp(exact(value), places)
          : null;
      },
    },
  },
  {
    ...{ name: "IsPositive", usage: "IsPositive(number)", takes: ["number"], gives: "boolean" },
    run: ([value]) => signOf(value) > 0,
  },
  {
    ...{ name: "IsNegative", usage: "IsNegative(number)", takes: ["number"], gives: "boolean" },
    run: ([value]) => signOf(value) < 0,
  },
  {
    ...{ name: "Len", usage: "Len(text)", takes: ["string"], gives: "number" },
    run: text((value = "") => value.length),
  },
  {
    ...{ name: "Find", usage: "Find(text, search, occurrence)", gives: "number" },
    ...{ takes: ["string", "string", "number"], optional: 1 },
    run: ([value, search, count = 1]) => nth(str(value), str(search), num(count)),
  },
  {
    ...{ name: "Concat", usage: "Concat(text, text, ...)", takes: ["any"], more: true },
    gives: "string",
    run: (values, scope, types) =>
      values.map((value, index) => textOf(value, types[index], scope)).join(""),
  },
  {
    ...{ name: "Contains", usage: "Contains(text, search)", takes: ["string", "string"] },
    ...{ gives: "boolean", run: text((value = "", search = "") => value.includes(search)) },
  },
  {
    ...{ name: "Startswith", usage: "Startswith(text, start)", takes: ["string", "string"] },
    ...{ gives: "boolean", run: text((value = "", start = "") => value.startsWith(start)) },
  },
  {
    ...{ name: "Endswith", usage: "Endswith(text, end)", takes: ["string", "string"] },
    ...{ gives: "boolean", run: text((value = "", end = "") => value.endsWith(end)) },
  },
  {
    ...{ name: "Lower", usage: "Lower(text)", takes: ["string"], gives: "string" },
    run: text((value = "") => value.toLocaleLowerCase("tr")),
  },
  {
    ...{ name: "Upper", usage: "Upper(text)", takes: ["string"], gives: "string" },
    run: text((value = "") => value.toLocaleUpperCase("tr")),
  },
  {
    ...{ name: "Trim", usage: "Trim(text)", takes: ["string"], gives: "string" },
    run: text((value = "") => value.trim()),
  },
  {
    ...{ name: "Substring", usage: "Substring(text, start, length)", gives: "string" },
    takes: ["string", "number", "number"],
    run: ([value, start, length]) => {
      const from = Math.max(whole(start) - 1, 0);
      return str(value).slice(from, from + Math.max(whole(length), 0));
    },
  },
  {
    ...{ name: "Replace", usage: "Replace(text, search, replacement)", gives: "string" },
    takes: ["string", "string", "string"],
    run: text((value = "", search = "", next = "") => {
      if (!search) return value;
      const parts = value.split(search);
      const length = value.length + (parts.length - 1) * (next.length - search.length);
      return length > MAX_FORMULA_TEXT ? null : parts.join(next);
    }),
  },
  {
    ...{ name: "Tostring", usage: "Tostring(value)", takes: ["any"], gives: "string" },
    run: ([value = ""], scope, types) => textOf(value, types[0], scope),
  },
  {
    ...{ name: "CaseInsensitiveEquals", usage: "CaseInsensitiveEquals(text, text)" },
    ...{ takes: ["string", "string"], gives: "boolean" },
    run: text((left = "", right = "") => foldCase(left) === foldCase(right)),
  },
  {
    ...{ name: "Now", usage: "Now()", takes: [], gives: "datetime" },
    run: (_, { now }) => now,
  },
  {
    ...{ name: "Newdate", usage: "Newdate(year, month, day, hour, minute, 'AM')" },
    ...{ takes: ["number", "number", "number", "number", "number", "string"], gives: "datetime" },
    ...{ unit: { at: 5, of: ["AM", "PM"] }, run: newDate },
  },
  {
    ...{ name: "Adddate", usage: "Adddate(date, number, 'DAY')" },
    takes: ["moment", "number", "string"],
    unit: { at: 2, of: ["YEAR", "MONTH", "DAY", "HOUR", "MINUTE"] },
    gives: ([type], unit) =>
      type === "date" && !/^(hour|minute)$/i.test(unit) ? type : "datetime",
    run: (values, scope, types) => shifted(values, scope, types, 1),
  },
  {
    ...{ name: "Subdate", usage: "Subdate(date, number, 'DAY')" },
    takes: ["moment", "number", "string"],
    unit: { at: 2, of: ["YEAR", "MONTH", "DAY", "HOUR", "MINUTE"] },
    gives: ([type], unit) =>
      type === "date" && !/^(hour|minute)$/i.test(unit) ? type : "datetime",
    run: (values, scope, types) => shifted(values, scope, types, -1),
  },
  {
    ...{ name: "DateBetween", usage: "DateBetween(from, to, 'days')", gives: "number" },
    takes: ["moment", "moment", "string"],
    unit: { at: 2, of: ["years", "months", "weeks", "days", "hours", "minutes"] },
    run: between,
  },
  {
    ...{ name: "Datecomp", usage: "Datecomp(date, date)", takes: ["moment", "moment"] },
    gives: "number",
    run: ([left, right]) => Math.trunc((num(left) - num(right)) / MINUTE) || 0,
  },
  {
    ...{ name: "Datepart", usage: "Datepart(date)", takes: ["moment"], gives: "date" },
    run: ([value], { timeZone }) => zonedDateTime(num(value), timeZone).date,
  },
  {
    ...{ name: "Timepart", usage: "Timepart(date)", takes: ["moment"], gives: "string" },
    run: ([value], { timeZone }) => zonedDateTime(num(value), timeZone).time,
  },
  ...(
    [
      ["Year", (wall) => wall.getUTCFullYear()],
      ["Month", (wall) => wall.getUTCMonth() + 1],
      ["Dayofmonth", (wall) => wall.getUTCDate()],
      ["Hour", (wall) => wall.getUTCHours()],
      ["Minute", (wall) => wall.getUTCMinutes()],
      ["Weekday", (wall) => wall.getUTCDay() + 1],
      [
        "Dayofyear",
        (wall) => Math.floor((wall.getTime() - Date.UTC(wall.getUTCFullYear(), 0, 1)) / DAY) + 1,
      ],
    ] as [string, (wall: Date) => number][]
  ).map(
    ([name, work]): FormulaFunction => ({
      ...{ name, usage: `${name}(date)`, takes: ["moment"], gives: "number", run: part(work) },
    }),
  ),
  {
    ...{ name: "Dayofweek", usage: "Dayofweek(date)", takes: ["moment"], gives: "string" },
    run: part((wall) => WEEKDAYS[wall.getUTCDay()] ?? null),
  },
  {
    ...{ name: "Timestamp", usage: "Timestamp(date)", takes: ["moment"], gives: "number" },
    run: ([value]) => num(value),
  },
  {
    ...{ name: "FromTimestamp", usage: "FromTimestamp(milliseconds)", takes: ["number"] },
    ...{ gives: "datetime", run: ([value]) => whole(value) },
  },
  {
    ...{ name: "And", usage: "And(condition, condition, ...)", takes: ["boolean"], more: true },
    ...{ gives: "boolean", run: (values) => values.every(Boolean) },
  },
  {
    ...{ name: "Or", usage: "Or(condition, condition, ...)", takes: ["boolean"], more: true },
    ...{ gives: "boolean", run: (values) => values.some(Boolean) },
  },
  {
    ...{ name: "Not", usage: "Not(condition)", takes: ["boolean"], gives: "boolean" },
    run: ([value]) => !value,
  },
  // Worked out by the evaluator itself: they look at a value that can be empty.
  {
    name: "If",
    usage: "If(condition, then, else)",
    takes: ["boolean", "same", "same"],
    gives: "same",
    run: () => null,
  },
  { name: "IsEmpty", usage: "IsEmpty(value)", takes: ["any"], gives: "boolean", run: () => null },
];

const sign = (
  name: string,
  takes: readonly Parameter[],
  gives: FormulaType,
  run: Run,
): FormulaFunction => ({ name, usage: name, takes, gives, run });
const added = exactly(quick.plus, (a, b) => a.plus(b));
const SIGNS: FormulaFunction[] = [
  sign("negate", ["number"], "number", (values, ...more) => times([values[0] ?? 0, -1], ...more)),
  sign(
    "-",
    ["number", "number"],
    "number",
    exactly(
      (a, b) => quick.plus(a, -b),
      (a, b) => a.plus(Fraction.of(b).times(-1)),
    ),
  ),
  sign("*", ["number", "number"], "number", times),
  sign(
    "/",
    ["number", "number"],
    "number",
    exactly(quick.over, (a, b) => a.over(b)),
  ),
  sign(
    "%",
    ["number", "number"],
    "number",
    exactly(
      (a, b) =>
        b !== 0 && Number.isSafeInteger(a) && Number.isSafeInteger(b) ? a % b || 0 : undefined,
      (a, b) => a.rest(b),
    ),
  ),
  sign("&&", ["boolean", "boolean"], "boolean", ([a, b]) => Boolean(a && b)),
  sign("||", ["boolean", "boolean"], "boolean", ([a, b]) => Boolean(a || b)),
  sign(
    "==",
    ["same", "same"],
    "boolean",
    compared((order) => order === 0),
  ),
  sign(
    "!=",
    ["same", "same"],
    "boolean",
    compared((order) => order !== 0),
  ),
  sign(
    "<",
    ["same", "same"],
    "boolean",
    compared((order) => order < 0),
  ),
  sign(
    ">",
    ["same", "same"],
    "boolean",
    compared((order) => order > 0),
  ),
  sign(
    "<=",
    ["same", "same"],
    "boolean",
    compared((order) => order <= 0),
  ),
  sign(
    ">=",
    ["same", "same"],
    "boolean",
    compared((order) => order >= 0),
  ),
  {
    ...{ name: "+", usage: "+", takes: ["same", "same"], gives: "same" },
    run: (values, ...more) =>
      typeof values[0] === "string" ? values[0] + str(values[1]) : added(values, ...more),
  },
];

/** The functions a person can use, in the order they are offered. */
export const FORMULA_FUNCTIONS: readonly FormulaFunction[] = [...list].sort((a, b) =>
  a.name < b.name ? -1 : 1,
);
const byName = new Map([
  ...list.map((entry) => [entry.name.toLowerCase(), entry] as const),
  ...SIGNS.map((entry) => [entry.name, entry] as const),
]);
export const formulaFunction = (name: string): FormulaFunction | undefined =>
  byName.get(name.toLowerCase());
/** A day used where a moment is needed is its first instant. */
export const momentOf = (day: string, timeZone: string): number => startOfZonedDay(day, timeZone);
