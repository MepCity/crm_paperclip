import {
  type DashboardComponent,
  type DashboardPeriod,
  type DashboardQuery,
  type DayRange,
  dashboardPeriodDays,
  monthsOf,
} from "@crm/core/dashboards";
import type { ReportGroup, ReportInput } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import {
  REPORT_JOIN_LINKS,
  relatedPath,
  relationKey,
  reportModules,
} from "@crm/core/definitions/report-relations";
import { ForbiddenError } from "@crm/core/errors";
import { zonedDay } from "@crm/core/format";
import type { Criteria, RecordData } from "@crm/core/records";
import { nextPeriodStart } from "@/modules/reports/engine";
import type { ReportResult } from "@/modules/reports/port";
import { executeReport, type ReportSource } from "@/modules/reports/record-port";
import type {
  ComponentResult,
  DashboardPoint,
  MeasureInfo,
  MonitorLine,
  RecordsRequest,
} from "./port";

export interface ComputeOptions {
  now: Date;
  timeZone: string;
  ownerNames: ReadonlyMap<string, string>;
  /** Replaces the period of every component while it is set. */
  period: DashboardPeriod | null;
  canViewModule(module: string): boolean;
  /** Null when the report is gone. */
  report(id: string): Promise<Pick<ReportInput, "module" | "criteria" | "related"> | null>;
  userId?: string;
}

/** A component over a report also takes its related modules, so it counts the rows of the report. */
type Related = Pick<ReportInput, "related">;

const allOf = (...parts: (Criteria | null)[]): Criteria | null => {
  const present = parts.filter((part) => part !== null);
  return present.length > 1 ? { groupOperator: "and", group: present } : (present[0] ?? null);
};
const within = (field: string, range: DayRange | null): Criteria | null =>
  range && { field, comparator: "between", value: [range.from, range.to] };

/** The report behind one number: the dashboard has no arithmetic or query of its own. */
function reportOf(
  query: DashboardQuery & Related,
  range: DayRange | null,
  grouping: ReportGroup | null,
  columns: readonly string[] = [],
): ReportInput {
  return {
    name: "",
    description: "",
    folder: "",
    module: query.module,
    columns,
    criteria: allOf(query.criteria, within(query.dateField, range)),
    grouping: grouping ? [grouping] : [],
    aggregates: query.measure.function === "count" ? [] : [query.measure],
    sort: null,
    ...(query.related ? { related: query.related } : {}),
  };
}

function rangesOf(component: DashboardComponent, options: ComputeOptions) {
  const period = options.period ?? component.period;
  return period
    ? dashboardPeriodDays(period, zonedDay(options.now, options.timeZone))
    : { current: null, previous: null };
}

/** Components of one dashboard often read the same records: each set is read once. */
export function sharedSource(
  service: ReportSource,
  components: readonly DashboardComponent[],
): ReportSource {
  const fields = new Map<string, Set<string>>();
  for (const item of components)
    for (const query of item.type === "monitor" ? item.rows : [item]) {
      const known = fields.get(query.module) ?? new Set<string>();
      fields.set(query.module, known);
      if (item.grouping) known.add(item.grouping.field);
      if (query.measure.function !== "count") known.add(query.measure.field);
    }
  const reads = new Map<string, Promise<readonly RecordData[]>>();
  const modules = new Map<string, ReturnType<ReportSource["getModule"]>>();
  const getModule = (module: string) => {
    const read = modules.get(module) ?? service.getModule(module);
    modules.set(module, read);
    return read;
  };
  return {
    getModule,
    getHomeCurrency: () => service.getHomeCurrency(),
    readAll(module, query) {
      // Fields no component is known to need, such as the links of a report's related modules.
      const extra = query.fields.filter((name) => !fields.get(module)?.has(name)).sort();
      const key = JSON.stringify([module, query.filters ?? null, extra]);
      const read =
        reads.get(key) ??
        getModule(module).then((metadata) => {
          const wanted = new Set([...(fields.get(module) ?? []), ...query.fields, "All_day"]);
          return service.readAll(module, {
            ...query,
            fields: metadata.fields.map((f) => f.apiName).filter((name) => wanted.has(name)),
          });
        });
      reads.set(key, read);
      return read;
    },
  };
}

const measureInfo = (query: DashboardQuery, result: ReportResult): MeasureInfo => ({
  function: query.measure.function,
  field: result.aggregates[0]?.field ?? null,
});
const amountOf = (
  query: DashboardQuery,
  count: number,
  aggregates: readonly (number | null)[],
): number | null => (query.measure.function === "count" ? count : (aggregates[0] ?? null));
/** A dropped field or filter would turn the number into the answer to another question. */
const isRestricted = (result: ReportResult) =>
  result.notes.includes("hiddenFields") || result.notes.includes("hiddenFilter");

const MAX_FILLED = 400;
/** Days, weeks or months without records belong on a time axis too. */
function fillGaps(
  points: readonly DashboardPoint[],
  component: DashboardComponent,
): readonly DashboardPoint[] {
  const unit = component.grouping?.unit;
  const { function: method } = component.measure;
  const dated = points.filter((point) => point.key !== null);
  if (!unit || component.order !== "group" || dated.length < 2) return points;
  const known = new Map(dated.map((point) => [point.key as string, point]));
  const keys = [...known.keys()].sort();
  const last = keys.at(-1) as string;
  const filled: DashboardPoint[] = [];
  for (let key = keys[0] as string; key <= last; key = nextPeriodStart(key, unit)) {
    if (filled.length >= MAX_FILLED) return points;
    filled.push(
      known.get(key) ?? {
        key,
        value: key,
        count: 0,
        amount: method === "count" || method === "sum" ? 0 : null,
      },
    );
  }
  if (component.grouping?.direction === "desc") filled.reverse();
  return [...filled, ...points.filter((point) => point.key === null)];
}

function ordered(points: readonly DashboardPoint[], order: DashboardComponent["order"]) {
  if (order === "group") return points;
  // Groups without a value come last in either direction; ties keep the order of the groups.
  return [...points].sort((a, b) => {
    if (a.amount === null || b.amount === null)
      return Number(a.amount === null) - Number(b.amount === null);
    return order === "value_desc" ? b.amount - a.amount : a.amount - b.amount;
  });
}

/** Takes over module and conditions of the chosen report; null when it is gone. */
async function withReport(
  component: DashboardComponent,
  options: ComputeOptions,
): Promise<(DashboardComponent & Related) | null> {
  if (!component.reportId) return component;
  const report = await options.report(component.reportId);
  // A report moved to another module no longer fits the measure and grouping.
  if (!report || report.module !== component.module) return null;
  return {
    ...component,
    criteria: allOf(report.criteria, component.criteria),
    ...(report.related ? { related: report.related } : {}),
  };
}

export async function computeComponent(
  service: ReportSource,
  stored: DashboardComponent,
  options: ComputeOptions,
): Promise<ComponentResult> {
  const { id } = stored;
  const unavailable = (
    reason: Extract<ComponentResult, { state: "unavailable" }>["reason"],
  ): ComponentResult => ({ id, state: "unavailable", reason });
  try {
    const component = await withReport(stored, options);
    if (!component) return unavailable("reportMissing");
    if (component.type !== "monitor" && !options.canViewModule(component.module))
      return unavailable("forbidden");
    const { current, previous } = rangesOf(component, options);
    const run = (
      query: DashboardQuery & Related,
      range: DayRange | null,
      grouping: ReportGroup | null,
    ) =>
      executeReport(service, reportOf(query, range, grouping), {
        now: () => options.now,
        timeZone: options.timeZone,
        ownerNames: options.ownerNames,
        limit: 0,
        canViewModule: options.canViewModule,
        ...(options.userId ? { userId: options.userId } : {}),
      });

    if (component.type === "monitor") {
      const range =
        current ??
        dashboardPeriodDays("last_3_months", zonedDay(options.now, options.timeZone)).current;
      // A long period shows its last twelve months.
      const months = monthsOf(range).slice(-12);
      const first = months[0] ?? range.from;
      const shown = { from: range.from > first ? range.from : first, to: range.to };
      const results = await Promise.all(
        component.rows.map((row) =>
          options.canViewModule(row.module)
            ? run(row, shown, { field: row.dateField, direction: "asc", unit: "month" })
            : null,
        ),
      );
      const lines = component.rows.map((row, index): MonitorLine => {
        const result = results[index];
        const line = { title: row.title, module: row.module };
        if (!result || isRestricted(result))
          return {
            ...line,
            measure: { function: row.measure.function, field: null },
            amounts: months.map(() => null),
            hidden: true,
          };
        const byMonth = new Map(result.groups.map((group) => [group.key, group]));
        return {
          ...line,
          hidden: false,
          measure: measureInfo(row, result),
          amounts: months.map((month) => {
            const group = byMonth.get(month);
            return group
              ? amountOf(row, group.count, group.aggregates)
              : row.measure.function === "count" || row.measure.function === "sum"
                ? 0
                : null;
          }),
        };
      });
      if (lines.every((line) => line.hidden)) return unavailable("restricted");
      return {
        id,
        state: "monitor",
        months,
        lines,
        range: shown,
        currency: lines.some((line) => line.measure.field?.dataType === "currency")
          ? (await service.getHomeCurrency()).isoCode
          : null,
        ownerNames: {},
      };
    }

    const [result, before] = await Promise.all([
      run(component, current, component.grouping),
      component.compare && previous ? run(component, previous, null) : null,
    ]);
    if (isRestricted(result)) return unavailable("restricted");
    if (result.notes.includes("tooManyRows")) return unavailable("failed");
    const all = ordered(
      fillGaps(
        result.groups.map((group) => ({
          key: group.key,
          value: group.value,
          count: group.count,
          amount: amountOf(component, group.count, group.aggregates),
        })),
        component,
      ),
      component.order,
    );
    const points = component.limit ? all.slice(0, component.limit) : all;
    const hidden = all.slice(points.length);
    const adds = ["count", "sum"].includes(component.measure.function);
    const measure = measureInfo(component, result);
    const names = new Set(points.map((point) => String(point.value)));
    return {
      id,
      state: "ready",
      module: component.module,
      measure,
      grouping: result.grouping[0] ?? null,
      points,
      count: result.rowCount,
      amount: amountOf(component, result.rowCount, result.totals),
      rest: hidden.length
        ? {
            groups: hidden.length,
            count: hidden.reduce((sum, point) => sum + point.count, 0),
            amount: adds ? rounded(hidden.map((point) => point.amount ?? 0)) : null,
          }
        : null,
      previous:
        before && previous
          ? {
              range: previous,
              count: before.rowCount,
              amount: amountOf(component, before.rowCount, before.totals),
            }
          : null,
      range: current,
      currency:
        measure.field && isReportNumber(measure.field) && measure.field.dataType === "currency"
          ? result.currency
          : null,
      ownerNames: Object.fromEntries(
        Object.entries(result.ownerNames).filter(([user]) => names.has(user)),
      ),
    };
  } catch (error) {
    if (error instanceof ForbiddenError) return unavailable("forbidden");
    console.error("Dashboard component failed", error instanceof Error ? error.message : "");
    return unavailable("failed");
  }
}
/** Sums of money stay free of binary noise such as 0.30000000000000004. */
const rounded = (values: readonly number[]) =>
  Number(values.reduce((sum, value) => sum + value, 0).toFixed(6));

/** Columns people recognise a record by, in this order. */
const NAME_FIELDS = [
  "Full_Name",
  "Account_Name",
  "Deal_Name",
  "Subject",
  "Event_Title",
  "Campaign_Name",
  "Product_Name",
  "Solution_Title",
  "Note_Title",
];
/** Account_Name and Product_Name are also references of other modules: the own name comes first. */
function nameField(module: string, visible: ReadonlySet<string>): string | undefined {
  const own = {
    Deals: "Deal_Name",
    Cases: "Subject",
    Quotes: "Subject",
    Sales_Orders: "Subject",
    Purchase_Orders: "Subject",
    Invoices: "Subject",
    Vendors: "Vendor_Name",
    Price_Books: "Price_Book_Name",
  }[module];
  return [own, ...NAME_FIELDS].find((field) => field && visible.has(field));
}
export const LISTED_RECORDS = 2000;

/**
 * The records behind one element, found by running the same report with its rows: the list
 * cannot disagree with the number that was clicked. Null when there is no such element.
 */
export async function componentRecords(
  service: ReportSource,
  stored: DashboardComponent,
  request: RecordsRequest,
  options: ComputeOptions,
): Promise<ReportResult | null> {
  const component = await withReport(stored, options);
  if (!component) return null;
  const monitor = component.type === "monitor";
  const query: (DashboardQuery & Related) | undefined = monitor
    ? component.rows[request.row ?? 0]
    : component;
  if (!query || !reportModules(query).every(options.canViewModule)) return null;
  const ranges = rangesOf(component, options);
  const range = request.previous ? ranges.previous : ranges.current;
  const grouping: ReportGroup | null = monitor
    ? { field: query.dateField, direction: "asc", unit: "month" }
    : request.group === undefined
      ? null
      : component.grouping;
  const namesIn = async (module: string) =>
    new Set((await service.getModule(module)).fields.map((f) => f.apiName));
  const visible = await namesIn(query.module);
  const name = nameField(query.module, visible);
  // Rows of one record differ in their related record, so that one is named too.
  const related = await Promise.all(
    (query.related ?? []).map(async (relation) => {
      const there = await namesIn(relation.module);
      const links = REPORT_JOIN_LINKS[relation.module]?.filter((link) => link !== relation.link);
      const shown = links ?? [nameField(relation.module, there) ?? ""];
      return shown
        .filter((field) => there.has(field))
        .map((field) => relatedPath(relationKey(relation), field));
    }),
  );
  const columns = [
    ...new Set(
      [
        name,
        component.grouping?.field,
        query.measure.function === "count" ? undefined : query.measure.field,
        query.dateField,
        "Owner",
      ]
        .filter((field): field is string => field !== undefined && visible.has(field))
        .concat(related.flat()),
    ),
  ];
  const result = await executeReport(service, reportOf(query, range, grouping, columns), {
    now: () => options.now,
    timeZone: options.timeZone,
    ownerNames: options.ownerNames,
    limit: Number.MAX_SAFE_INTEGER,
    canViewModule: options.canViewModule,
    ...(options.userId ? { userId: options.userId } : {}),
  });
  if (isRestricted(result)) return null;
  const group =
    request.group === undefined
      ? { start: 0, count: result.rowCount, aggregates: result.totals }
      : (result.groups.find((node) => node.key === request.group) ?? {
          start: 0,
          count: 0,
          aggregates: [],
        });
  return {
    ...result,
    rows: result.rows.slice(group.start, group.start + Math.min(group.count, LISTED_RECORDS)),
    rowCount: group.count,
    totals: group.aggregates,
    grouping: [],
    groups: [],
  };
}
