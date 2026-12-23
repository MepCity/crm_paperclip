import {
  type DashboardComponent,
  type DashboardMeasure,
  type DashboardPeriod,
  type DashboardQuery,
  type DayRange,
  dashboardPeriodDays,
  monthsOf,
} from "@crm/core/dashboards";
import type { ReportGroup, ReportInput } from "@crm/core/definitions";
import {
  REPORT_JOIN_LINKS,
  relatedPath,
  relationKey,
  reportModules,
} from "@crm/core/definitions/report-relations";
import { ForbiddenError } from "@crm/core/errors";
import { addDays, type FiscalYearSettings, zonedDay } from "@crm/core/format";
import type { Criteria, RecordData } from "@crm/core/records";
import { amountOf, chartPoints } from "@/modules/reports/chart";
import { periodStart } from "@/modules/reports/engine";
import type { ChartPoint, ReportResult } from "@/modules/reports/port";
import { executeReport, type ReportSource } from "@/modules/reports/record-port";
import { HISTORY_PERIODS, periodsBefore } from "./anomaly";
import { anomalyPoints, cohortTable } from "./comparisons";
import type { ComponentResult, MeasureInfo, MonitorLine, RecordsRequest } from "./port";

export interface ComputeOptions {
  now: Date;
  timeZone: string;
  /** Decides quarters and years; the calendar year when omitted. */
  fiscalYear?: FiscalYearSettings | undefined;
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
  grouping: readonly ReportGroup[],
  columns: readonly string[] = [],
  second?: DashboardMeasure,
): ReportInput {
  return {
    name: "",
    description: "",
    folder: "",
    module: query.module,
    columns,
    criteria: allOf(query.criteria, within(query.dateField, range)),
    grouping,
    aggregates: [query.measure, second].flatMap((measure) =>
      !measure || measure.function === "count" ? [] : [measure],
    ),
    sort: null,
    ...(query.related ? { related: query.related } : {}),
  };
}

function rangesOf(component: DashboardComponent, options: ComputeOptions) {
  const period = options.period ?? component.period;
  if (!period) return { current: null, previous: null };
  const ranges = dashboardPeriodDays(
    period,
    zonedDay(options.now, options.timeZone),
    options.fiscalYear,
  );
  const unit = component.type === "anomaly" ? component.grouping?.unit : undefined;
  // Half a month cannot be compared with whole ones: the first period is always a whole one.
  return unit
    ? {
        ...ranges,
        current: {
          ...ranges.current,
          from: periodStart(ranges.current.from, unit, options.fiscalYear),
        },
      }
    : ranges;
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
      for (const group of [item.grouping, item.breakdown]) if (group) known.add(group.field);
      for (const measure of [query.measure, item.second])
        if (measure && measure.function !== "count") known.add(measure.field);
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
  field: query.measure.function === "count" ? null : (result.aggregates[0]?.field ?? null),
});
/** A dropped field or filter would turn the number into the answer to another question. */
const isRestricted = (result: ReportResult) =>
  result.notes.includes("hiddenFields") || result.notes.includes("hiddenFilter");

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
      grouping: readonly ReportGroup[] = [],
      second?: DashboardMeasure,
    ) =>
      executeReport(service, reportOf(query, range, grouping, [], second), {
        now: () => options.now,
        timeZone: options.timeZone,
        fiscalYear: options.fiscalYear,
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
            ? run(row, shown, [{ field: row.dateField, direction: "asc", unit: "month" }])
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
              ? amountOf(row.measure, group.count, group.aggregates)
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

    const { grouping, breakdown, second } = component;
    if (component.type === "cohort" && grouping && breakdown) {
      const [result, across] = await Promise.all([
        run(component, current, [grouping, breakdown]),
        run(component, current, [breakdown]),
      ]);
      if (isRestricted(result)) return unavailable("restricted");
      if (result.notes.includes("tooManyRows")) return unavailable("failed");
      const [rowGrouping, columnGrouping] = result.grouping;
      if (!rowGrouping || !columnGrouping) return unavailable("restricted");
      const measure = measureInfo(component, result);
      return {
        id,
        state: "cohort",
        module: component.module,
        measure,
        grouping: rowGrouping,
        breakdown: columnGrouping,
        ...cohortTable(result.groups, across.groups, {
          measure: component.measure,
          order: component.order,
          limit: component.limit,
          grouping,
          breakdown,
          fiscalYear: options.fiscalYear,
        }),
        count: result.rowCount,
        amount: amountOf(component.measure, result.rowCount, result.totals),
        range: current,
        currency: measure.field?.dataType === "currency" ? result.currency : null,
        ownerNames: result.ownerNames,
      };
    }
    const [result, before] = await Promise.all([
      run(component, current, grouping ? [grouping] : [], second),
      component.compare && previous ? run(component, previous) : null,
    ]);
    if (isRestricted(result)) return unavailable("restricted");
    if (result.notes.includes("tooManyRows")) return unavailable("failed");
    const anomaly = component.type === "anomaly" && grouping?.unit ? grouping.unit : null;
    const history =
      anomaly && current
        ? await run(
            component,
            {
              from: periodsBefore(current.from, anomaly, HISTORY_PERIODS, options.fiscalYear),
              to: addDays(current.from, -1),
            },
            [{ field: component.dateField, direction: "asc", unit: anomaly }],
          )
        : null;
    const today = zonedDay(options.now, options.timeZone);
    const { points, rest, bands } = anomaly
      ? anomalyPoints(history?.groups ?? [], result.groups, {
          measure: component.measure,
          unit: anomaly,
          start: current?.from ?? null,
          end: current && current.to < today ? current.to : today,
          fiscalYear: options.fiscalYear,
        })
      : {
          // A group without records has no place between two measures.
          ...chartPoints(
            result.groups,
            second ? { ...component, grouping: null } : component,
            options.fiscalYear,
          ),
          bands: undefined,
        };
    const byKey = new Map(result.groups.map((group) => [group.key, group]));
    const beside = (point: ChartPoint) => byKey.get(point.key)?.aggregates ?? [];
    const own = component.measure.function === "count" ? 0 : 1;
    const horizontal = second && {
      measure: {
        function: second.function,
        field: second.function === "count" ? null : (result.aggregates[own]?.field ?? null),
      },
      amounts: points.map((point) => amountOf(second, point.count, beside(point).slice(own))),
    };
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
      amount: amountOf(component.measure, result.rowCount, result.totals),
      rest,
      ...(horizontal ? { second: horizontal } : {}),
      ...(bands ? { bands } : {}),
      previous:
        before && previous
          ? {
              range: previous,
              count: before.rowCount,
              amount: amountOf(component.measure, before.rowCount, before.totals),
            }
          : null,
      range: current,
      currency: [measure.field, horizontal?.measure.field].some(
        (field) => field?.dataType === "currency",
      )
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
    Services__s: "Service_Name",
    Appointments__s: "Appointment_Name",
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
  const { breakdown } = component;
  const cell = breakdown && request.group !== undefined && request.breakdown !== undefined;
  const grouping: readonly ReportGroup[] = monitor
    ? [{ field: query.dateField, direction: "asc", unit: "month" }]
    : request.group === undefined || !component.grouping
      ? []
      : cell
        ? [component.grouping, breakdown]
        : [component.grouping];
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
        breakdown?.field,
        ...[query.measure, component.second].map((measure) =>
          !measure || measure.function === "count" ? undefined : measure.field,
        ),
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
    fiscalYear: options.fiscalYear,
    ownerNames: options.ownerNames,
    limit: Number.MAX_SAFE_INTEGER,
    canViewModule: options.canViewModule,
    ...(options.userId ? { userId: options.userId } : {}),
  });
  if (isRestricted(result)) return null;
  const row = result.groups.find((node) => node.key === request.group);
  const group =
    request.group === undefined
      ? { start: 0, count: result.rowCount, aggregates: result.totals }
      : ((cell ? row?.groups.find((node) => node.key === request.breakdown) : row) ?? {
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
