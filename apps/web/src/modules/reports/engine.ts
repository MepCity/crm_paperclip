import type { ReportAggregateFunction, ReportDateUnit } from "@crm/core/definitions";
import { isCategoryPath } from "@crm/core/definitions/report-categories";
import { recordCountModule } from "@crm/core/definitions/report-relations";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpanOf,
  fiscalWeekStart,
  shiftFiscalSpan,
  zonedDay,
} from "@crm/core/format";
import type { FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import type { JoinedReportGroup, ReportGrouping, ReportGroupNode, ReportResult } from "./port";

export interface EngineInput {
  records: readonly RecordData[];
  /** `by`: the groups follow their first summary (or their record count), not their value. */
  grouping: readonly (ReportGrouping & { direction: "asc" | "desc"; by?: "summary" | undefined })[];
  aggregates: readonly { field: FieldDefinition; function: ReportAggregateFunction }[];
  sort: { field: FieldDefinition; direction: "asc" | "desc" } | null;
  ownerNames: Readonly<Record<string, string>>;
  timeZone: string;
  /** Decides quarters and years; the calendar year when omitted. */
  fiscalYear?: FiscalYearSettings | undefined;
  /** The number a record adds to a total: money of any currency in the home currency. */
  amount?: (record: RecordData, path: string) => FieldValue | undefined;
  /** Detail rows can repeat the primary record when traversing a chain. */
  distinctPrimary?: boolean;
  /** Identity of the visible record supplying a field, or null for an empty join. */
  recordId?: (record: RecordData, path: string) => string | null;
  moduleIds?: (record: RecordData, module: string) => readonly string[];
}

const isEmpty = (value: FieldValue | undefined) =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** The calendar day of a stored date or date-time in the report's time zone. */
function localDay(value: string, timeZone: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = Date.parse(value);
  return Number.isFinite(time) ? zonedDay(time, timeZone) : null;
}

export function periodKey(
  value: FieldValue | undefined,
  unit: ReportDateUnit,
  timeZone: string,
  fiscalYear?: FiscalYearSettings,
): string | null {
  if (isEmpty(value)) return null;
  const day = localDay(String(value), timeZone);
  return day && periodStart(day, unit, fiscalYear);
}

/** First day of the period, so that keys also sort by time. */
export function periodStart(
  day: string,
  unit: ReportDateUnit,
  fiscalYear: FiscalYearSettings = CALENDAR_FISCAL_YEAR,
): string {
  if (unit === "month") return `${day.slice(0, 7)}-01`;
  if (unit === "quarter" || unit === "year") return fiscalSpanOf(fiscalYear, unit, day).from;
  if (unit === "calendar_quarter") return fiscalSpanOf(CALENDAR_FISCAL_YEAR, "quarter", day).from;
  if (unit === "calendar_year") return `${day.slice(0, 4)}-01-01`;
  if (unit === "fiscal_week") return fiscalWeekStart(fiscalYear, day);
  if (unit === "week") {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  }
  return day;
}

/** First day of the period after the one that starts on `start`. */
export function nextPeriodStart(
  start: string,
  unit: ReportDateUnit,
  fiscalYear: FiscalYearSettings = CALENDAR_FISCAL_YEAR,
): string {
  if (unit === "quarter" || unit === "year")
    return shiftFiscalSpan(fiscalYear, fiscalSpanOf(fiscalYear, unit, start), 1).from;
  const date = new Date(`${start}T00:00:00Z`);
  if (unit === "day") date.setUTCDate(date.getUTCDate() + 1);
  else if (unit === "week" || unit === "fiscal_week") date.setUTCDate(date.getUTCDate() + 7);
  else
    date.setUTCMonth(
      date.getUTCMonth() + (unit === "calendar_year" ? 12 : unit === "calendar_quarter" ? 3 : 1),
    );
  return date.toISOString().slice(0, 10);
}

type Reference = { id?: unknown; name?: unknown; module?: unknown };
const reference = (value: FieldValue): Reference | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Reference)
    : null;

/** Identity of a group: two accounts with the same name stay two groups. */
function groupKey(
  group: ReportGrouping,
  value: FieldValue | undefined,
  timeZone: string,
  fiscalYear: FiscalYearSettings | undefined,
): { key: string | null; value: FieldValue } {
  if (isEmpty(value)) return { key: null, value: null };
  const present = value as FieldValue;
  if (group.unit) {
    const start = periodKey(present, group.unit, timeZone, fiscalYear);
    return { key: start, value: start };
  }
  const target = reference(present);
  if (target) {
    if (typeof target.id !== "string") return { key: null, value: null };
    return { key: `${String(target.module ?? "")}:${target.id}`, value: present };
  }
  return {
    key: Array.isArray(present) ? JSON.stringify(present) : String(present),
    value: present,
  };
}

const collator = new Intl.Collator("tr", { numeric: true, sensitivity: "variant" });
/** Order of two present values as people read them: picklists keep their configured order. */
function compare(
  field: FieldDefinition,
  a: FieldValue,
  b: FieldValue,
  ownerNames: Readonly<Record<string, string>>,
): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  if (field.dataType === "datetime") return Date.parse(String(a)) - Date.parse(String(b));
  if (field.dataType === "picklist" && field.picklist) {
    const place = (value: FieldValue) => {
      const index = field.picklist?.findIndex((option) => option.storedValue === value) ?? -1;
      return index < 0 ? Number.MAX_SAFE_INTEGER : index;
    };
    const order = place(a) - place(b);
    if (order) return order;
  }
  const text = (value: FieldValue) => {
    if (field.dataType === "ownerlookup")
      return (Array.isArray(value) ? value : [value])
        .map((id) => ownerNames[String(id)] ?? String(id))
        .join(", ");
    const target = reference(value);
    if (target) return String(target.name ?? target.id ?? "");
    return Array.isArray(value) ? value.map(String).join(", ") : String(value);
  };
  return collator.compare(text(a), text(b));
}

function numberOf(value: FieldValue | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && /^-?\d{1,15}$/.test(value)) return Number(value);
  return null;
}
const decimals = (value: number) => {
  const text = String(value);
  return text.includes("e") ? 10 : (text.split(".")[1]?.length ?? 0);
};

/** Null when no record has a value: "nothing entered" is not zero. */
export function aggregate(
  values: readonly (FieldValue | undefined)[],
  method: ReportAggregateFunction,
): number | null {
  if (method === "unique") {
    const distinct = new Set<string>();
    for (const value of values) {
      if (value == null || (typeof value === "string" && value.trim() === "")) continue;
      const target = reference(value);
      if (target) {
        if (typeof target.id === "string" && !isRestrictedId(target.id))
          distinct.add(JSON.stringify([target.module, target.id]));
      } else if (!Array.isArray(value)) distinct.add(JSON.stringify(value));
    }
    return distinct.size;
  }
  const numbers = values.map(numberOf).filter((value): value is number => value !== null);
  if (numbers.length === 0) return null;
  if (method === "min") return numbers.reduce((a, b) => Math.min(a, b));
  if (method === "max") return numbers.reduce((a, b) => Math.max(a, b));
  // Rounded to the finest value entered, so 0.1 + 0.2 stays 0.3.
  const places = numbers.reduce((most, value) => Math.max(most, decimals(value)), 0);
  const sum = Number(numbers.reduce((a, b) => a + b, 0).toFixed(Math.min(places, 10)));
  return method === "sum" ? sum : sum / numbers.length;
}

export function summarizeReport(
  records: readonly RecordData[],
  {
    aggregates,
    recordId,
    moduleIds,
    amount,
  }: Pick<EngineInput, "aggregates" | "recordId" | "moduleIds" | "amount">,
) {
  return aggregates.map(({ field, function: method }) => {
    const path = field.apiName;
    const module = recordCountModule(path);
    const seen = new Set<string>();
    if (method === "unique" && module) {
      for (const record of records)
        for (const id of moduleIds?.(record, module) ?? []) seen.add(id);
      return seen.size;
    }
    const idOf = method === "sum" || method === "average" ? recordId : undefined;
    const values = [];
    for (const record of records) {
      if (idOf) {
        const id = idOf(record, path);
        if (id === null || seen.has(id)) continue;
        seen.add(id);
      }
      values.push(method !== "unique" && amount ? amount(record, path) : record.fields[path]);
    }
    return aggregate(values, method);
  });
}

/** Orders the records, forms the groups and adds up. Every record lands in exactly one group. */
export function computeReport(input: EngineInput): {
  records: readonly RecordData[];
  groups: readonly ReportGroupNode[];
  totals: readonly (number | null)[];
  primaryCount?: number;
} {
  const { grouping, aggregates, sort, ownerNames, timeZone } = input;
  const entries = input.records.map((record, index) => ({
    record,
    index,
    keys: grouping.map((group) =>
      groupKey(group, record.fields[group.field.apiName], timeZone, input.fiscalYear),
    ),
  }));
  const summarize = (rows: readonly { record: RecordData }[]) =>
    summarizeReport(
      rows.map(({ record }) => record),
      input,
    );
  const primaryCount = (rows: readonly { record: RecordData }[]) =>
    new Set(rows.map(({ record }) => record.id)).size;
  /** Per level and record, what its group is ordered by; only for levels ordered by a summary. */
  const ranks = grouping.map((group, level) => {
    if (group.by !== "summary") return null;
    const groups = new Map<string, (typeof entries)[number][]>();
    for (const entry of entries) {
      const path = JSON.stringify(entry.keys.slice(0, level + 1).map(({ key }) => key));
      const found = groups.get(path);
      if (found) found.push(entry);
      else groups.set(path, [entry]);
    }
    return new Map(
      [...groups.values()].flatMap((rows) => {
        // Links to records this person may not see share one group: no single one earned its total.
        const hidden = isRestrictedId(reference(rows[0]?.keys[level]?.value ?? null)?.id);
        const rank = hidden
          ? null
          : aggregates.length
            ? (summarize(rows)[0] ?? null)
            : input.distinctPrimary
              ? primaryCount(rows)
              : rows.length;
        return rows.map(({ index }) => [index, rank] as const);
      }),
    );
  });
  entries.sort((a, b) => {
    for (const [level, group] of grouping.entries()) {
      const left = a.keys[level] as (typeof a.keys)[number];
      const right = b.keys[level] as (typeof b.keys)[number];
      if (left.key === right.key) continue;
      // Records without a value come last in either direction.
      if (left.key === null) return 1;
      if (right.key === null) return -1;
      if (isCategoryPath(group.field.apiName))
        return compare(group.field, left.value, right.value, ownerNames);
      const rank = ranks[level];
      if (rank) {
        const [one, other] = [rank.get(a.index) ?? null, rank.get(b.index) ?? null];
        // A group without any amount follows those that have one; equal ones follow their value.
        if ((one === null) !== (other === null)) return one === null ? 1 : -1;
        if (one !== null && other !== null && one !== other)
          return group.direction === "asc" ? one - other : other - one;
      }
      const order = group.unit
        ? left.key < right.key
          ? -1
          : 1
        : compare(group.field, left.value, right.value, ownerNames) ||
          (left.key < right.key ? -1 : 1);
      return rank || group.direction === "asc" ? order : -order;
    }
    if (sort) {
      const left = a.record.fields[sort.field.apiName];
      const right = b.record.fields[sort.field.apiName];
      if (isEmpty(left) !== isEmpty(right)) return isEmpty(left) ? 1 : -1;
      if (!isEmpty(left)) {
        const order = compare(sort.field, left as FieldValue, right as FieldValue, ownerNames);
        if (order) return sort.direction === "asc" ? order : -order;
      }
    }
    return a.index - b.index;
  });
  const build = (level: number, from: number, to: number): ReportGroupNode[] => {
    if (level >= grouping.length) return [];
    const nodes: ReportGroupNode[] = [];
    for (let start = from; start < to; ) {
      const head = (entries[start] as (typeof entries)[number]).keys[level];
      let end = start + 1;
      while (end < to && entries[end]?.keys[level]?.key === head?.key) end += 1;
      const rows = entries.slice(start, end);
      nodes.push({
        key: head?.key ?? null,
        value: head?.value ?? null,
        start,
        count: end - start,
        ...(input.distinctPrimary ? { primaryCount: primaryCount(rows) } : {}),
        aggregates: summarize(rows),
        groups: build(level + 1, start, end),
      });
      start = end;
    }
    return nodes;
  };
  return {
    records: entries.map((entry) => entry.record),
    groups: build(0, 0, entries.length),
    totals: summarize(entries),
    ...(input.distinctPrimary ? { primaryCount: primaryCount(entries) } : {}),
  };
}

/** Merge the shared keys while keeping each report's independently computed counts and summaries. */
export function alignReportGroups(
  parts: readonly (ReportResult | null)[],
  grouping: ReportGrouping | undefined,
  direction: "asc" | "desc",
  limit: number,
  coveredGroups: readonly (readonly ReportGroupNode[] | undefined)[],
) {
  const groups = new Map<
    string | null,
    {
      order: Pick<ReportGroupNode, "key" | "value">;
      covered: boolean;
      group: JoinedReportGroup;
    }
  >();
  for (const [index, part] of parts.entries()) {
    if (!part?.rowCount) continue;
    const nodes = part.groups.length
      ? part.groups
      : [
          {
            key: null,
            value: null,
            start: 0,
            count: part.rowCount,
            aggregates: part.totals,
            groups: [],
          },
        ];
    for (const [position, node] of nodes.entries()) {
      // Align by the original key. Only the public node goes into the result.
      const original = coveredGroups[index]?.[position];
      const order = original ?? node;
      const found = groups.get(order.key)?.group;
      const slots = [...(found?.parts ?? parts.map(() => null))];
      slots[index] = node;
      groups.set(order.key, {
        order,
        covered: Boolean(original && order.key !== null),
        group: {
          key: node.key,
          value: node.value,
          parts: slots,
          count: Math.max(found?.count ?? 0, node.count),
          shown: 0,
        },
      });
    }
  }
  const ordered = [...groups.values()];
  if (grouping) {
    const owners = parts.find((part) => part)?.ownerNames ?? {};
    ordered.sort(({ order: a }, { order: b }) => {
      if (a.key === null) return 1;
      if (b.key === null) return -1;
      const keys = a.key < b.key ? -1 : 1;
      const order = grouping.unit
        ? keys
        : compare(grouping.field, a.value, b.value, owners) || keys;
      return direction === "asc" ? order : -order;
    });
  }
  let detailCount = 0;
  const result = ordered.map(({ group, covered }, index) => {
    const available = Math.max(
      ...group.parts.map((node, index) =>
        node ? Math.max(0, Math.min(node.count, (parts[index]?.rows.length ?? 0) - node.start)) : 0,
      ),
    );
    const shown = Math.min(available, limit - detailCount);
    detailCount += shown;
    return { ...group, shown, key: covered ? `masked:${index}` : group.key };
  });
  return {
    groups: result,
    detailCount,
    rowCount: result.reduce((count, group) => count + group.count, 0),
  };
}

/** Missing rows occupy blank cells in their own report band. */
export function joinedDetailRow(
  group: JoinedReportGroup,
  parts: readonly (ReportResult | null)[],
  offset: number,
) {
  return group.parts.map((node, index) =>
    node && offset < node.count ? (parts[index]?.rows[node.start + offset] ?? null) : null,
  );
}
