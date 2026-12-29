import { errorText, ValidationError } from "../../errors";
import {
  addDays,
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpanOf,
  shiftFiscalSpan,
  wallClockAsUtc,
  zonedDay,
} from "../../format";
import { compareText, containsText, foldCase, hasWordStart, sameText, searchKey } from "../../text";
import { isAllDayValue, storedInstant } from "../activities";
import { isCheckbox, storedValue } from "../checkboxes";
import { commentsText, isCommentList } from "../comments";
import type {
  Comparator,
  Criteria,
  CriteriaToken,
  CriteriaValue,
  FieldDefinition,
  FieldValue,
  RecordData,
  RollingWindow,
  SortSpec,
} from "../contract";
import { isFileField, recordFiles } from "../files";
import { isMultiLookup, linkedRefs, singleLookup } from "../multi-lookup";
import { isSortable } from "../sortable";
import { storedSearchKeys } from "./discovery";
import { categoryStoredValues } from "./lead-status";
import { acceptsFieldValue, isValidDateOnly } from "./validation";

const DAY_MS = 86_400_000;
const COMPARATORS = new Set<Comparator>([
  "equal",
  "contains",
  "not_contains",
  "less_equal",
  "not_equal",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_not_empty",
  "less_than",
  "greater_than",
  "greater_equal",
  "between",
  "not_between",
]);
const NUMBER_TYPES = new Set(["integer", "double", "currency"]);
const PERIODS = new Set([
  "TOMORROW",
  "YESTERDAY",
  "TILL_YESTERDAY",
  "STARTING_TOMORROW",
  "THIS_WEEK",
  "PREVIOUS_WEEK",
  "THIS_MONTH",
  "PREVIOUS_MONTH",
  "THIS_YEAR",
  "PREVIOUS_YEAR",
  "NEXT_YEAR",
  "CURRENT_FY",
  "PREVIOUS_FY",
  "NEXT_FY",
  "CURRENT_FQ",
  "PREVIOUS_FQ",
  "NEXT_FQ",
]);
const TEXT_TYPES = new Set([
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "lookup",
  "autonumber",
]);
const CRITERIA_UNITS = new Set(["days", "weeks", "months"]);
const HOUR_MS = 3_600_000;
const WINDOW_MS = { hours: HOUR_MS, days: DAY_MS, weeks: 7 * DAY_MS } as const;

/** A list compares thousands of records with the same few days. */
const dayStarts = new Map<string, number>();
function dateOnlyStart(value: string): number {
  let start = dayStarts.get(value);
  if (start === undefined) {
    start = Date.parse(`${value}T00:00:00.000Z`);
    if (dayStarts.size >= 1_000) dayStarts.clear();
    dayStarts.set(value, start);
  }
  return start;
}

function addCalendarMonths(instant: Date, months: number): number {
  const year = instant.getUTCFullYear();
  const month = instant.getUTCMonth();
  const day = instant.getUTCDate();
  const targetMonth = month + months;
  const daysInTarget = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    targetMonth,
    Math.min(day, daysInTarget),
    instant.getUTCHours(),
    instant.getUTCMinutes(),
    instant.getUTCSeconds(),
    instant.getUTCMilliseconds(),
  );
}

function subtractCalendarMonths(instant: Date, months: number): number {
  const year = instant.getUTCFullYear();
  const month = instant.getUTCMonth();
  const day = instant.getUTCDate();
  const targetMonth = month - months;
  const daysInTarget = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    targetMonth,
    Math.min(day, daysInTarget),
    instant.getUTCHours(),
    instant.getUTCMinutes(),
    instant.getUTCSeconds(),
    instant.getUTCMilliseconds(),
  );
}

function addMonthsFromUtcMidnight(utcMs: number, months: number): number {
  const date = new Date(utcMs);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const targetMonth = month + months;
  const daysInTarget = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return Date.UTC(year, targetMonth, Math.min(day, daysInTarget));
}

function subtractMonthsFromUtcMidnight(utcMs: number, months: number): number {
  const date = new Date(utcMs);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const targetMonth = month - months;
  const daysInTarget = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  return Date.UTC(year, targetMonth, Math.min(day, daysInTarget));
}

function unitStart(now: Date, unit: string): number {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (unit === "days") return dayStart;
  if (unit === "weeks") return dayStart - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

function nextUnitStart(now: Date, unit: string): number {
  const current = unitStart(now, unit);
  if (unit === "days") return current + DAY_MS;
  if (unit === "weeks") return current + 7 * DAY_MS;
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return Date.UTC(year, month + 1, 1);
}

function relativeBounds(
  direction: "previous" | "next",
  count: number,
  unit: string,
  now: Date,
): readonly [number, number] {
  if (direction === "previous") {
    const end = unitStart(now, unit);
    if (unit === "days") return [end - count * DAY_MS, end];
    if (unit === "weeks") return [end - count * 7 * DAY_MS, end];
    return [subtractMonthsFromUtcMidnight(end, count), end];
  }
  const start = nextUnitStart(now, unit);
  if (unit === "days") return [start, start + count * DAY_MS];
  if (unit === "weeks") return [start, start + count * 7 * DAY_MS];
  return [start, addMonthsFromUtcMidnight(start, count)];
}

function isAgeOrDueToken(
  value: CriteriaToken,
): value is Extract<CriteriaToken, { token: "AGEINDAYS" | "DUEINDAYS" }> {
  return value.token === "AGEINDAYS" || value.token === "DUEINDAYS";
}

function validAgeDueToken(record: Record<string, unknown>): boolean {
  if (typeof record.offset !== "number" || !Number.isInteger(record.offset) || record.offset < 0)
    return false;
  const keys = Object.keys(record);
  if (keys.length === 2) return true;
  if (keys.length === 3 && typeof record.unit === "string" && CRITERIA_UNITS.has(record.unit))
    return true;
  return false;
}

export interface CriteriaRuntime {
  userId: string;
  now: Date;
  /** Zone in which days, weeks and months begin; UTC when omitted. */
  timeZone?: string;
  /** Decides the fiscal years and quarters; the calendar year when omitted. */
  fiscalYear?: FiscalYearSettings | undefined;
  /** The records are compared as they are stored: a checkbox without a value is an unticked one. */
  stored?: true;
}

type Bounds = readonly [number, number] | null;
/** What follows from a runtime alone; one runtime serves all records that a query looks at. */
interface RuntimeDays {
  /** `now` as a day and as a clock reading of the zone, both encoded as UTC. */
  day?: CriteriaRuntime;
  clock?: CriteriaRuntime;
  bounds: Map<CriteriaToken, Bounds>;
}
const runtimeDays = new WeakMap<CriteriaRuntime, RuntimeDays>();
function daysOf(runtime: CriteriaRuntime): RuntimeDays {
  let days = runtimeDays.get(runtime);
  if (!days) {
    days = { bounds: new Map() };
    runtimeDays.set(runtime, days);
  }
  return days;
}
/** The days a token stands for, worked out once per token and runtime. */
function boundsOnce(token: CriteriaToken, runtime: CriteriaRuntime, make: () => Bounds): Bounds {
  const { bounds } = daysOf(runtime);
  let known = bounds.get(token);
  if (known === undefined) {
    known = make();
    bounds.set(token, known);
  }
  return known;
}

export const DEFAULT_LIST_SORT: SortSpec = { field: "id", order: "desc" };

function isValueList(value: CriteriaValue): value is readonly FieldValue[] {
  return Array.isArray(value);
}

export function isCriteriaToken(value: CriteriaValue): value is CriteriaToken {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !("token" in value))
    return false;
  const record = value as unknown as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    record.token === "CURRENTUSER" ||
    record.token === "CURRENTTIME" ||
    record.token === "TODAY" ||
    record.token === "NEXT7DAYS" ||
    record.token === "TODAYANDOVERDUE"
  )
    return keys.length === 1;
  if (record.token === "AGEINDAYS" || record.token === "DUEINDAYS") return validAgeDueToken(record);
  if (record.token === "RELATIVE")
    return (
      keys.length === 4 &&
      (record.direction === "previous" || record.direction === "next") &&
      typeof record.count === "number" &&
      Number.isInteger(record.count) &&
      record.count >= 1 &&
      typeof record.unit === "string" &&
      CRITERIA_UNITS.has(record.unit)
    );
  if (record.token === "PERIOD")
    return keys.length === 2 && typeof record.name === "string" && PERIODS.has(record.name);
  if (record.token === "WITHIN")
    return (
      keys.length === 4 &&
      (record.direction === "last" || record.direction === "next") &&
      typeof record.count === "number" &&
      Number.isInteger(record.count) &&
      record.count >= 1 &&
      record.count <= 1000 &&
      typeof record.unit === "string" &&
      Object.hasOwn(WINDOW_MS, record.unit)
    );
  if (record.token === "CATEGORY") return keys.length === 2 && typeof record.name === "string";
  return false;
}

function comparatorFits(
  field: FieldDefinition,
  comparator: Comparator,
  value: CriteriaValue,
): boolean {
  if (isFileField(field))
    return (comparator === "is_empty" || comparator === "is_not_empty") && value === null;
  if (isMultiLookup(field)) return comparatorFits(singleLookup(field), comparator, value);
  if (isChoiceList(field)) {
    if (comparator === "is_empty" || comparator === "is_not_empty") return value === null;
    return (
      (comparator === "equal" || comparator === "not_equal") &&
      (typeof value === "string"
        ? value.length > 0
        : isValueList(value) &&
          value.length > 0 &&
          value.every((id) => typeof id === "string" && id.length > 0))
    );
  }
  if (
    (field.acceptsJsonArray && !isCommentList(field)) ||
    field.dataType === "ALARM" ||
    field.dataType === "RRULE"
  )
    return false;
  if (isCriteriaToken(value) && value.token === "CURRENTTIME")
    return (
      field.dataType === "datetime" &&
      ["less_than", "less_equal", "greater_than", "greater_equal"].includes(comparator)
    );
  if (
    field.dataType === "lookup" &&
    (comparator === "equal" || comparator === "not_equal") &&
    typeof value === "object" &&
    value !== null
  )
    return acceptsFieldValue(field, value as FieldValue);
  if (comparator === "is_empty" || comparator === "is_not_empty") return value === null;
  if (["contains", "not_contains", "starts_with", "ends_with"].includes(comparator))
    return TEXT_TYPES.has(field.dataType) && typeof value === "string";
  if (field.dataType === "multi_module_lookup") return false;
  if (["date", "datetime"].includes(field.dataType)) {
    // Hours do not exist on a date.
    if (isCriteriaToken(value) && value.token === "WITHIN")
      return (
        (comparator === "equal" || comparator === "not_equal") &&
        (field.dataType === "datetime" || value.unit !== "hours")
      );
    if (comparator === "less_equal") {
      return (
        isCriteriaToken(value) &&
        (isAgeOrDueToken(value) || value.token === "NEXT7DAYS" || value.token === "TODAYANDOVERDUE")
      );
    }
    if (comparator === "not_equal") return typeof value === "string" && isValidDateOnly(value);
    if (comparator === "equal") {
      if (isCriteriaToken(value)) {
        return value.token === "TODAY" || value.token === "PERIOD" || value.token === "RELATIVE";
      }
      return typeof value === "string" && isValidDateOnly(value);
    }
    if (comparator === "less_than" || comparator === "greater_than") {
      return typeof value === "string" && isValidDateOnly(value);
    }
    if (comparator === "between" || comparator === "not_between") {
      return (
        isValueList(value) &&
        value.length === 2 &&
        typeof value[0] === "string" &&
        typeof value[1] === "string" &&
        isValidDateOnly(value[0]) &&
        isValidDateOnly(value[1]) &&
        value[0] <= value[1]
      );
    }
    return false;
  }
  // bigint columns store digit strings; the filter panel sends plain numbers for them while
  // existing string equality keeps working.
  if (
    NUMBER_TYPES.has(field.dataType) ||
    (field.dataType === "bigint" && (typeof value === "number" || isValueList(value)))
  ) {
    const number = (item: FieldValue) =>
      typeof item === "number" &&
      (field.dataType === "bigint" ? Number.isSafeInteger(item) : acceptsFieldValue(field, item));
    if (comparator === "between" || comparator === "not_between")
      return (
        isValueList(value) &&
        value.length === 2 &&
        value.every(number) &&
        (value[0] as number) <= (value[1] as number)
      );
    return (
      ["equal", "not_equal", "less_than", "less_equal", "greater_than", "greater_equal"].includes(
        comparator,
      ) &&
      typeof value === "number" &&
      number(value)
    );
  }
  if (comparator !== "equal" && comparator !== "not_equal") return false;
  if (TEXT_TYPES.has(field.dataType))
    return typeof value === "string" || (comparator === "equal" && value === null);
  if (field.dataType === "picklist" || field.dataType === "ownerlookup") {
    if (isValueList(value))
      return value.length > 0 && value.every((item) => typeof item === "string");
    // Retain existing scalar equality and saved-view tokens.
    if (comparator !== "equal")
      return field.dataType === "picklist" && (typeof value === "string" || value === null);
    if (isCriteriaToken(value))
      return field.dataType === "picklist"
        ? value.token === "CATEGORY"
        : value.token === "CURRENTUSER";
    return typeof value === "string" || value === null;
  }
  if (field.dataType === "boolean") return comparator === "equal" && typeof value === "boolean";
  // Existing scalar equality (not panel operators) remains available for IDs/references.
  return (
    comparator === "equal" &&
    !isValueList(value) &&
    !isCriteriaToken(value) &&
    acceptsFieldValue(field, value as FieldValue)
  );
}

/** Comments are matched and sorted by their words; other values stay as they are. */
const plainText = (
  field: FieldDefinition | undefined,
  value: FieldValue | undefined,
): FieldValue => (field && isCommentList(field) ? commentsText(value) : (value ?? null));

/** Fields holding several choices: a criterion matches when one of them is among its values. */
const isChoiceList = (field: FieldDefinition | undefined) =>
  field?.acceptsJsonArray === true &&
  (field.apiName === "Tag" || field.dataType === "multiselectpicklist");

const LINE_ITEM_PRODUCT = /^(Quoted|Ordered|Purchase|Invoiced)_Items\.Product_Name$/;

/** Adds the virtual "<line items>.Product_Name" filter fields of modules with line items. */
export function withLineItemFilterFields(
  fields: ReadonlyMap<string, FieldDefinition>,
): ReadonlyMap<string, FieldDefinition> {
  const out = new Map(fields);
  for (const [name, field] of fields)
    if (field.dataType === "subform")
      out.set(`${name}.Product_Name`, {
        apiName: `${name}.Product_Name`,
        label: "Product Name",
        dataType: "lookup",
        required: false,
        readOnly: true,
        unique: false,
        massUpdate: false,
        views: { view: false, create: false, edit: false, quickCreate: false },
        lookup: { module: "Products" },
      });
  return out;
}

/** The lookups of the line items of a document: they lead its lists like a field of its own. */
export const lineItemLookups = (fields: readonly FieldDefinition[]): FieldDefinition[] => {
  const all = withLineItemFilterFields(new Map(fields.map((field) => [field.apiName, field])));
  return [...all.values()].filter(({ apiName }) => LINE_ITEM_PRODUCT.test(apiName));
};

export function validateCriteria(
  criteria: Criteria,
  fields: ReadonlyMap<string, FieldDefinition>,
): void {
  if ("group" in criteria) {
    if (criteria.groupOperator !== "and" && criteria.groupOperator !== "or")
      throw new ValidationError({
        filters: [errorText("unknownGroupOperator", "Unknown group operator.")],
      });
    for (const child of criteria.group) validateCriteria(child, fields);
    return;
  }
  const field = fields.get(criteria.field);
  if (
    !field ||
    !COMPARATORS.has(criteria.comparator) ||
    !comparatorFits(field, criteria.comparator, criteria.value)
  )
    throw new ValidationError({
      filters: [errorText("unknownFieldComparator", "Unknown field or comparator.")],
    });
}

function equalValues(left: FieldValue, right: FieldValue): boolean {
  if (
    typeof left === "object" &&
    left !== null &&
    typeof right === "object" &&
    right !== null &&
    "id" in left &&
    "id" in right
  )
    return left.id === right.id && left.module === right.module;
  return left === right;
}

/** Days of a fiscal year or quarter; `now` is a clock reading encoded as UTC. */
function fiscalBounds(
  unit: "quarter" | "year",
  shift: number,
  { now, fiscalYear = CALENDAR_FISCAL_YEAR }: CriteriaRuntime,
): readonly [number, number] {
  const current = fiscalSpanOf(fiscalYear, unit, now.toISOString().slice(0, 10));
  const { from, to } = shiftFiscalSpan(fiscalYear, current, shift);
  return [dateOnlyStart(from), dateOnlyStart(addDays(to, 1))];
}

function periodBounds(
  expected: CriteriaToken,
  runtime: CriteriaRuntime,
): readonly [number, number] | null {
  const { now } = runtime;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  if (expected.token === "NEXT7DAYS") return [-Infinity, start + 8 * DAY_MS];
  if (expected.token === "TODAYANDOVERDUE") return [-Infinity, start + DAY_MS];
  if (expected.token === "TODAY") return [start, start + DAY_MS];
  if (expected.token !== "PERIOD") return null;
  const week = start - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  switch (expected.name) {
    case "TOMORROW":
      return [start + DAY_MS, start + 2 * DAY_MS];
    case "YESTERDAY":
      return [start - DAY_MS, start];
    case "TILL_YESTERDAY":
      return [-Infinity, start];
    case "STARTING_TOMORROW":
      return [start + DAY_MS, Infinity];
    case "THIS_WEEK":
      return [week, week + 7 * DAY_MS];
    case "PREVIOUS_WEEK":
      return [week - 7 * DAY_MS, week];
    case "THIS_MONTH":
      return [Date.UTC(year, month, 1), Date.UTC(year, month + 1, 1)];
    case "PREVIOUS_MONTH":
      return [Date.UTC(year, month - 1, 1), Date.UTC(year, month, 1)];
    case "THIS_YEAR":
      return [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1)];
    case "PREVIOUS_YEAR":
      return [Date.UTC(year - 1, 0, 1), Date.UTC(year, 0, 1)];
    case "NEXT_YEAR":
      return [Date.UTC(year + 1, 0, 1), Date.UTC(year + 2, 0, 1)];
    case "CURRENT_FY":
      return fiscalBounds("year", 0, runtime);
    case "PREVIOUS_FY":
      return fiscalBounds("year", -1, runtime);
    case "NEXT_FY":
      return fiscalBounds("year", 1, runtime);
    case "CURRENT_FQ":
      return fiscalBounds("quarter", 0, runtime);
    case "PREVIOUS_FQ":
      return fiscalBounds("quarter", -1, runtime);
    case "NEXT_FQ":
      return fiscalBounds("quarter", 1, runtime);
  }
}

function matchesEqual(
  field: string,
  value: FieldValue,
  expected: CriteriaValue,
  runtime: CriteriaRuntime,
  fields: ReadonlyMap<string, FieldDefinition>,
): boolean {
  if (isValueList(expected)) return expected.some((option) => equalValues(value, option));
  if (isCriteriaToken(expected)) {
    if (expected.token === "CURRENTUSER") return value === runtime.userId;
    if (
      expected.token === "TODAY" ||
      expected.token === "PERIOD" ||
      expected.token === "NEXT7DAYS" ||
      expected.token === "TODAYANDOVERDUE"
    ) {
      const bounds = boundsOnce(expected, runtime, () => periodBounds(expected, runtime));
      const parsed = typeof value === "string" ? Date.parse(value) : NaN;
      return bounds !== null && parsed >= bounds[0] && parsed < bounds[1];
    }
    if (expected.token === "RELATIVE") {
      const { direction, count, unit } = expected;
      const bounds = boundsOnce(expected, runtime, () =>
        relativeBounds(direction, count, unit, runtime.now),
      );
      const parsed = typeof value === "string" ? Date.parse(value) : NaN;
      return bounds !== null && parsed >= bounds[0] && parsed < bounds[1];
    }
    if (expected.token === "CATEGORY") {
      const { name } = expected;
      return (
        categoryStoredValues(field, name).some((stored) => value === stored) ||
        // Deal stages carry their category, so added and renamed stages count too.
        (fields.get(field)?.picklist ?? []).some(
          (option) => option.storedValue === value && option.stage?.category === name,
        )
      );
    }
    return false;
  }
  const fieldDef = fields.get(field);
  if (["date", "datetime"].includes(fieldDef?.dataType ?? "") && typeof expected === "string") {
    const parsed = typeof value === "string" ? Date.parse(value) : NaN;
    if (!Number.isFinite(parsed)) return false;
    const start = dateOnlyStart(expected);
    return parsed >= start && parsed < start + DAY_MS;
  }
  if (
    TEXT_TYPES.has(fieldDef?.dataType ?? "") &&
    typeof value === "string" &&
    typeof expected === "string"
  )
    return sameText(value, expected);
  return equalValues(value, expected);
}

function matchesContains(value: FieldValue, expected: CriteriaValue): boolean {
  return typeof value === "string" && typeof expected === "string" && containsText(value, expected);
}

function matchesAge(value: FieldValue, expected: CriteriaValue, runtime: CriteriaRuntime): boolean {
  if (
    isCriteriaToken(expected) &&
    (expected.token === "NEXT7DAYS" || expected.token === "TODAYANDOVERDUE")
  ) {
    const bounds = boundsOnce(expected, runtime, () => periodBounds(expected, runtime));
    const parsed = typeof value === "string" ? Date.parse(value) : NaN;
    return bounds !== null && parsed >= bounds[0] && parsed < bounds[1];
  }
  if (
    !isCriteriaToken(expected) ||
    (expected.token !== "AGEINDAYS" && expected.token !== "DUEINDAYS") ||
    typeof value !== "string"
  )
    return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  const unit = expected.unit ?? "days";
  const nowMs = runtime.now.getTime();
  if (expected.token === "DUEINDAYS") {
    if (parsed <= nowMs) return false;
    if (unit === "days") return parsed <= nowMs + expected.offset * DAY_MS;
    if (unit === "weeks") return parsed <= nowMs + expected.offset * 7 * DAY_MS;
    return parsed <= addCalendarMonths(runtime.now, expected.offset);
  }
  if (unit === "days") return Math.floor((nowMs - parsed) / DAY_MS) <= expected.offset;
  if (unit === "weeks") return Math.floor((nowMs - parsed) / DAY_MS) <= expected.offset * 7;
  return parsed >= subtractCalendarMonths(runtime.now, expected.offset);
}

/** `value` and `now` are instants for a date-time and days encoded as UTC for a date. */
function isWithin(value: FieldValue, window: RollingWindow, now: Date, date: boolean): boolean {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(at)) return false;
  const span = window.count * WINDOW_MS[window.unit];
  const from = window.direction === "last" ? now.getTime() - span : now.getTime();
  const to = window.direction === "last" ? now.getTime() : now.getTime() + span;
  return at >= from && at <= to + (date ? DAY_MS - 1 : 0);
}

// Criteria carry safe integers, so a stored value beyond the safe range is further out than any
// criteria value: map it to +/-Infinity instead of losing precision in Number().
function bigintDigitsToNumber(digits: string): number {
  const asNumber = Number(digits);
  if (Number.isSafeInteger(asNumber)) return asNumber;
  return digits.startsWith("-") ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
}

/** One linked record is enough for a condition; a negative one holds when none fits it. */
function matchesLinks(
  record: RecordData,
  criteria: Extract<Criteria, { field: string }>,
  runtime: CriteriaRuntime,
  field: FieldDefinition,
): boolean {
  const refs = linkedRefs(record.fields[criteria.field]);
  if (criteria.comparator === "is_empty") return refs.length === 0;
  if (criteria.comparator === "is_not_empty") return refs.length > 0;
  const single = new Map([[criteria.field, singleLookup(field)]]);
  const any = (comparator: Comparator) =>
    refs.some((ref) =>
      matches(
        { id: record.id, fields: { [criteria.field]: ref } },
        { ...criteria, comparator },
        runtime,
        single,
      ),
    );
  if (criteria.value === null) return criteria.comparator === "equal" && refs.length === 0;
  if (criteria.comparator === "not_equal") return !any("equal");
  if (criteria.comparator === "not_contains") return !any("contains");
  return any(criteria.comparator);
}

export function matches(
  record: RecordData,
  criteria: Criteria,
  runtime: CriteriaRuntime,
  fields: ReadonlyMap<string, FieldDefinition>,
): boolean {
  if ("group" in criteria) {
    return criteria.groupOperator === "and"
      ? criteria.group.every((child) => matches(record, child, runtime, fields))
      : criteria.group.some((child) => matches(record, child, runtime, fields));
  }
  // A leaf on a field absent from module metadata is published but does not constrain.
  if (!fields.has(criteria.field)) return true;
  if (LINE_ITEM_PRODUCT.test(criteria.field)) {
    const rows = record.fields[criteria.field.split(".")[0] as string];
    const ids = (Array.isArray(rows) ? rows : []).flatMap((row) => {
      const ref = (row as { Product_Name?: { id?: string } } | null)?.Product_Name;
      return ref?.id ? [ref.id] : [];
    });
    const wanted = Array.isArray(criteria.value) ? criteria.value : [criteria.value];
    const any = ids.some((id) => wanted.includes(id));
    return criteria.comparator === "not_equal" ? !any : any;
  }
  const definition = fields.get(criteria.field);
  if (definition && isFileField(definition)) {
    const count = recordFiles(record.fields[criteria.field]).length;
    return criteria.comparator === "is_empty"
      ? count === 0
      : criteria.comparator === "is_not_empty" && count > 0;
  }
  if (definition && isMultiLookup(definition))
    return matchesLinks(record, criteria, runtime, definition);
  if (
    runtime.stored &&
    definition &&
    isCheckbox(definition) &&
    record.fields[criteria.field] == null
  )
    return criteria.comparator === "equal"
      ? criteria.value === false
      : criteria.comparator === "is_not_empty";
  const raw = plainText(fields.get(criteria.field), record.fields[criteria.field]);
  if (isChoiceList(fields.get(criteria.field))) {
    const chosen = Array.isArray(raw) ? raw : [];
    if (criteria.comparator === "is_empty") return chosen.length === 0;
    if (criteria.comparator === "is_not_empty") return chosen.length > 0;
    const wanted: readonly unknown[] = Array.isArray(criteria.value)
      ? criteria.value
      : [criteria.value];
    const any = chosen.some((item) =>
      wanted.includes(item && typeof item === "object" && "id" in item ? item.id : item),
    );
    return criteria.comparator === "equal" ? any : criteria.comparator === "not_equal" && !any;
  }
  if (isCriteriaToken(criteria.value) && criteria.value.token === "CURRENTTIME") {
    const parsed =
      typeof raw === "string"
        ? storedInstant(record, criteria.field, raw, runtime.timeZone ?? "UTC")
        : NaN;
    if (!Number.isFinite(parsed)) return false;
    const instant = runtime.now.getTime();
    switch (criteria.comparator) {
      case "less_than":
        return parsed < instant;
      case "less_equal":
        return parsed <= instant;
      case "greater_than":
        return parsed > instant;
      case "greater_equal":
        return parsed >= instant;
      default:
        return false;
    }
  }
  // Equality by opaque ID serves related lists; other text values still match names.
  if (
    fields.get(criteria.field)?.dataType === "lookup" &&
    (criteria.comparator === "equal" || criteria.comparator === "not_equal") &&
    typeof criteria.value === "string" &&
    typeof raw === "object" &&
    raw !== null &&
    "id" in raw &&
    raw.id === criteria.value
  )
    return criteria.comparator === "equal";
  if (
    fields.get(criteria.field)?.dataType === "lookup" &&
    typeof criteria.value === "object" &&
    criteria.value !== null &&
    !Array.isArray(criteria.value) &&
    (criteria.comparator === "equal" || criteria.comparator === "not_equal")
  ) {
    const equal = equalValues(raw, criteria.value as FieldValue);
    return criteria.comparator === "equal" ? equal : !equal;
  }
  const plain =
    fields.get(criteria.field)?.dataType === "lookup" &&
    typeof raw === "object" &&
    raw !== null &&
    "id" in raw
      ? typeof raw.name === "string"
        ? raw.name
        : null
      : fields.get(criteria.field)?.dataType === "bigint" &&
          typeof raw === "string" &&
          typeof criteria.value !== "string" &&
          /^-?\d+$/.test(raw)
        ? bigintDigitsToNumber(raw)
        : raw;
  // Days, weeks and months are compared as clock readings of the zone, encoded as UTC, so every
  // boundary below is a plain UTC one. "Within the last / next n days" counts elapsed time instead.
  const timeZone = runtime.timeZone ?? "UTC";
  const dataType = fields.get(criteria.field)?.dataType;
  const elapsed = isCriteriaToken(criteria.value) && isAgeOrDueToken(criteria.value);
  if (isCriteriaToken(criteria.value) && criteria.value.token === "WITHIN") {
    const day = dataType === "date" || isAllDayValue(record, criteria.field);
    const now = day ? new Date(dateOnlyStart(zonedDay(runtime.now, timeZone))) : runtime.now;
    const inside = isWithin(plain, criteria.value, now, day);
    return criteria.comparator === "not_equal" ? !inside : inside;
  }
  let value = plain;
  let dayRuntime = runtime;
  if (dataType === "date") {
    const days = daysOf(runtime);
    days.day ??= {
      ...runtime,
      now: new Date(dateOnlyStart(zonedDay(runtime.now, timeZone))),
    };
    dayRuntime = days.day;
  } else if (dataType === "datetime" && !elapsed) {
    const days = daysOf(runtime);
    days.clock ??= {
      ...runtime,
      now: new Date(wallClockAsUtc(runtime.now.getTime(), timeZone)),
    };
    dayRuntime = days.clock;
    const at = typeof plain === "string" ? Date.parse(plain) : Number.NaN;
    if (Number.isFinite(at) && !isAllDayValue(record, criteria.field))
      value = new Date(wallClockAsUtc(at, timeZone)).toISOString();
  }
  switch (criteria.comparator) {
    case "equal":
      return matchesEqual(criteria.field, value, criteria.value, dayRuntime, fields);
    case "not_equal":
      return !matchesEqual(criteria.field, value, criteria.value, dayRuntime, fields);
    case "is_empty":
      return value === null || value === "";
    case "is_not_empty":
      return value !== null && value !== "";
    case "starts_with":
    case "ends_with":
      return (
        typeof value === "string" &&
        typeof criteria.value === "string" &&
        (criteria.comparator === "starts_with"
          ? foldCase(value).startsWith(foldCase(criteria.value))
          : foldCase(value).endsWith(foldCase(criteria.value)))
      );
    case "less_than": {
      const fieldDef = fields.get(criteria.field);
      if (
        ["date", "datetime"].includes(fieldDef?.dataType ?? "") &&
        typeof criteria.value === "string"
      ) {
        const parsed = typeof value === "string" ? Date.parse(value) : NaN;
        if (!Number.isFinite(parsed)) return false;
        return parsed < dateOnlyStart(criteria.value);
      }
      return (
        typeof value === "number" && typeof criteria.value === "number" && value < criteria.value
      );
    }
    case "greater_than": {
      const fieldDef = fields.get(criteria.field);
      if (
        ["date", "datetime"].includes(fieldDef?.dataType ?? "") &&
        typeof criteria.value === "string"
      ) {
        const parsed = typeof value === "string" ? Date.parse(value) : NaN;
        if (!Number.isFinite(parsed)) return false;
        return parsed >= dateOnlyStart(criteria.value) + DAY_MS;
      }
      return (
        typeof value === "number" && typeof criteria.value === "number" && value > criteria.value
      );
    }
    case "greater_equal":
      return (
        typeof value === "number" && typeof criteria.value === "number" && value >= criteria.value
      );
    case "between":
    case "not_between": {
      const fieldDef = fields.get(criteria.field);
      if (["date", "datetime"].includes(fieldDef?.dataType ?? "") && isValueList(criteria.value)) {
        const parsed = typeof value === "string" ? Date.parse(value) : NaN;
        if (!Number.isFinite(parsed)) return false;
        const low = dateOnlyStart(criteria.value[0] as string);
        const high = dateOnlyStart(criteria.value[1] as string) + DAY_MS;
        const inside = parsed >= low && parsed < high;
        return criteria.comparator === "between" ? inside : !inside;
      }
      if (typeof value !== "number" || !isValueList(criteria.value)) return false;
      const inside =
        value >= (criteria.value[0] as number) && value <= (criteria.value[1] as number);
      return criteria.comparator === "between" ? inside : !inside;
    }
    case "contains":
      return matchesContains(value, criteria.value);
    case "not_contains":
      return !matchesContains(value, criteria.value);
    case "less_equal":
      return typeof criteria.value === "number"
        ? typeof value === "number" && value <= criteria.value
        : matchesAge(value, criteria.value, dayRuntime);
    default:
      return false;
  }
}

/** The typed text anywhere in a field, or each typed word at the start of any field's words. */
export function listSearchMatcher(
  search: string | undefined,
  fields: readonly string[] = ["Full_Name", "Company", "Email", "Phone"],
): ((record: RecordData) => boolean) | undefined {
  const needle = searchKey(search?.trim() ?? "");
  if (!needle) return undefined;
  const words = needle.match(/[\p{L}\p{N}]+/gu) ?? [];
  const keyOf = storedSearchKeys(fields);
  if (words.length === 0 || words[0] === needle) return (record) => keyOf(record).includes(needle);
  return (record) => {
    const key = keyOf(record);
    return key.includes(needle) || words.every((word) => hasWordStart(key, word));
  };
}

function compareDecimal(left: string, right: string): number {
  // Whole numbers of the same length sort as text, which is much cheaper on a long list.
  if (left.length === right.length) return left < right ? -1 : left > right ? 1 : 0;
  const a = BigInt(left);
  const b = BigInt(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

type SortKey = string | number | bigint | boolean | null;
/** Another text to go by for the name of a person or user; undefined keeps the value itself. */
export type NameKey = (field: string, record: RecordData) => string | undefined;
/** Checks the order that is asked for; answers how a value is compared, or undefined for the id. */
function sortKeys(
  sort: SortSpec,
  fields: ReadonlyMap<string, FieldDefinition>,
  nameKey: NameKey | undefined,
): ((record: RecordData) => SortKey) | undefined {
  if (sort.order !== "asc" && sort.order !== "desc")
    throw new ValidationError({ sort: [errorText("unknownSort", "Unknown sort field or order.")] });
  if (sort.field === "id") return undefined;
  const field = fields.get(sort.field);
  if (!field || !isSortable(field))
    throw new ValidationError({ sort: [errorText("unknownSort", "Unknown sort field or order.")] });
  // The options have an order of their own; any other text follows them in the order of texts.
  const places =
    field.dataType === "picklist" && field.picklist && !field.alphabetical
      ? new Map(field.picklist.map(({ storedValue }, index) => [storedValue, index]))
      : undefined;
  const texts =
    field.dataType === "picklist" && field.alphabetical
      ? new Map(field.picklist?.map((option) => [option.storedValue, option.displayValue]))
      : undefined;
  const normalize = (value: FieldValue): SortKey => {
    if (value === null || value === "") return null;
    if (places) return places.get(String(value)) ?? String(value);
    if (texts) return texts.get(String(value)) ?? String(value);
    // Kept as text because it can be longer than a number.
    if (field.dataType === "bigint" && typeof value === "string")
      return /^-?\d+$/.test(value) ? BigInt(value) : null;
    if (typeof value === "object") {
      if (!("id" in value)) return null;
      return field.dataType === "lookup"
        ? typeof value.name === "string"
          ? value.name || null
          : null
        : typeof value.id === "string"
          ? value.id
          : null;
    }
    if (["date", "datetime"].includes(field.dataType) && typeof value === "string")
      return Date.parse(value);
    return value;
  };
  // The value of a linked record is worked out already; nothing there means that no record is linked.
  const linked = sort.field.includes(".");
  const orderedValue = ({ fields: values }: RecordData): FieldValue =>
    linked ? (values[sort.field] ?? null) : storedValue(field, values[sort.field]);
  return (record) =>
    nameKey?.(sort.field, record) || normalize(plainText(field, orderedValue(record)));
}
/** Records without a value come last in both directions. */
function compareKeys(left: SortKey, right: SortKey, direction: number): number {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  const comparison =
    typeof left === "string" && typeof right === "string"
      ? compareText(left, right)
      : typeof left !== typeof right
        ? // The place of an option before a text that is none.
          typeof left === "string"
          ? 1
          : -1
        : left < right
          ? -1
          : left > right
            ? 1
            : 0;
  return direction * comparison;
}

export function sortRecords(
  records: readonly RecordData[],
  sort: SortSpec,
  fields: ReadonlyMap<string, FieldDefinition>,
  nameKey?: NameKey,
): RecordData[] {
  const keyOf = sortKeys(sort, fields, nameKey);
  const direction = sort.order === "asc" ? 1 : -1;
  const copy = [...records];
  if (!keyOf) return copy.sort((a, b) => compareDecimal(a.id, b.id) * direction);
  // Ties keep the default id-descending order. Array.sort is stable.
  return copy
    .sort((a, b) => compareDecimal(b.id, a.id))
    .map((record) => ({ record, key: keyOf(record) }))
    .sort((a, b) => compareKeys(a.key, b.key, direction))
    .map(({ record }) => record);
}

/** By id, the oldest first. */
export const sortById = (records: Iterable<RecordData>): RecordData[] =>
  [...records].sort((a, b) => compareDecimal(a.id, b.id));

/** From here on putting all records in order costs no more than picking the first ones. */
const MAX_PICKED = 1_000;
/** The beginning of `sortRecords`, without putting the others in order. */
export function firstRecords(
  records: readonly RecordData[],
  sort: SortSpec,
  fields: ReadonlyMap<string, FieldDefinition>,
  count: number,
  nameKey?: NameKey,
): RecordData[] {
  const keyOf = sortKeys(sort, fields, nameKey);
  const all = () => sortRecords(records, sort, fields, nameKey).slice(0, count);
  if (count > MAX_PICKED || records.length <= count * 4) return all();
  const direction = sort.order === "asc" ? 1 : -1;
  type Row = { record: RecordData; key: SortKey };
  const compare = (a: RecordData, aKey: SortKey, b: RecordData, bKey: SortKey) =>
    keyOf
      ? compareKeys(aKey, bKey, direction) || compareDecimal(b.id, a.id)
      : compareDecimal(a.id, b.id) * direction;
  const inOrder = (a: Row, b: Row) => compare(a.record, a.key, b.record, b.key);
  let kept: Row[] = [];
  let last: Row | undefined;
  for (const record of records) {
    const key = keyOf ? keyOf(record) : null;
    // A date that is none has no place in an order that only looks at some of the records.
    if (Number.isNaN(key)) return all();
    // Most records end here, before anything is made for them.
    if (last && compare(record, key, last.record, last.key) >= 0) continue;
    if (kept.push({ record, key }) < count * 2) continue;
    kept = kept.sort(inOrder).slice(0, count);
    last = kept[count - 1];
  }
  return kept
    .sort(inOrder)
    .slice(0, count)
    .map(({ record }) => record);
}

function modifiedTimestamp(record: RecordData, readable: boolean): number | null {
  if (!readable) return null;
  const raw = record.fields.Modified_Time;
  if (typeof raw !== "string" || !raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function compareRelevanceTie(
  aRecord: RecordData,
  aTime: number | null,
  bRecord: RecordData,
  bTime: number | null,
): number {
  if (aTime === null) return bTime === null ? compareDecimal(bRecord.id, aRecord.id) : 1;
  if (bTime === null) return -1;
  if (aTime !== bTime) return bTime - aTime;
  return compareDecimal(bRecord.id, aRecord.id);
}

/** Orders records by relevance score desc, Modified_Time desc (nulls last), then id desc. */
export function sortByRelevance(
  records: readonly RecordData[],
  scoreOf: (record: RecordData) => number,
  modifiedTimeReadable: boolean,
): RecordData[] {
  return records
    .map((record) => ({
      record,
      score: scoreOf(record),
      time: modifiedTimestamp(record, modifiedTimeReadable),
    }))
    .sort((a, b) => b.score - a.score || compareRelevanceTie(a.record, a.time, b.record, b.time))
    .map(({ record }) => record);
}

/**
 * Top-k relevance selection for paged search. Uses a bounded buffer like `firstRecords` so
 * 100k matched rows avoid sorting the full set and skip Modified_Time parsing whenever a row's
 * score already trails the current k-th cutoff.
 */
export function firstByRelevance(
  records: readonly RecordData[],
  scoreOf: (record: RecordData) => number,
  modifiedTimeReadable: boolean,
  count: number,
): RecordData[] {
  if (count <= 0) return [];
  if (count > MAX_PICKED || records.length <= count * 4)
    return sortByRelevance(records, scoreOf, modifiedTimeReadable).slice(0, count);
  type Row = { record: RecordData; score: number; time: number | null };
  const inOrder = (a: Row, b: Row) =>
    b.score - a.score || compareRelevanceTie(a.record, a.time, b.record, b.time);
  let kept: Row[] = [];
  let last: Row | undefined;
  for (const record of records) {
    const score = scoreOf(record);
    if (last && score < last.score) continue;
    const time = modifiedTimestamp(record, modifiedTimeReadable);
    if (
      last &&
      score === last.score &&
      compareRelevanceTie(record, time, last.record, last.time) >= 0
    )
      continue;
    if (kept.push({ record, score, time }) < count * 2) continue;
    kept = kept.sort(inOrder).slice(0, count);
    last = kept[count - 1];
  }
  return kept
    .sort(inOrder)
    .slice(0, count)
    .map(({ record }) => record);
}
