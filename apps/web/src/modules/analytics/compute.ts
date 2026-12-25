import {
  componentModules,
  type DashboardComparison,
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
import type { Criteria } from "@crm/core/records";
import type { FieldChanges } from "@crm/core/records/field-changes";
import { amountOf, chartPoints, type PrimaryGroupCounter } from "@/modules/reports/chart";
import { nextPeriodStart, periodStart } from "@/modules/reports/engine";
import type { ChartPoint, ReportGroupNode, ReportResult } from "@/modules/reports/port";
import { executeReport, type ReportSource } from "@/modules/reports/record-port";
import { countToShow } from "@/modules/reports/report-count";
import { HISTORY_PERIODS, periodsBefore } from "./anomaly";
import { cohortTable, durationTable } from "./cohort";
import { adds, anomalyPoints, divided, emptyAmount, ratioPoints, toPoints } from "./comparisons";
import { conversionRows, onlyReached, reachedStages } from "./conversion";
import type {
  AnomalySeries,
  ComparedColumn,
  ComparedLine,
  ComponentResult,
  MeasureInfo,
  MonitorLine,
  RecordsRequest,
} from "./port";
import {
  allOf,
  categoryField,
  derivedDefinition,
  elapsedField,
  ROLE_FIELD,
  roleField,
  withDerived,
} from "./sources";
import { matchesStage, type StageVisit, stageVisits, summarizeStages, visitDays } from "./stages";

export { sharedSource } from "./sources";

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
  report(
    id: string,
  ): Promise<Pick<
    ReportInput,
    "module" | "criteria" | "related" | "quickViewId" | "joined"
  > | null>;
  userId?: string;
  /** Names of the roles, and the role of every person. */
  roles?(): Promise<{ names: ReadonlyMap<string, string>; of: ReadonlyMap<string, string> }>;
  /** What the timelines know about one field, by record. */
  changes?(module: string, field: string): Promise<ReadonlyMap<string, FieldChanges>>;
}

/** A component over a report also takes its related modules, so it counts the rows of the report. */
type Related = Pick<ReportInput, "related" | "quickViewId">;
type Measured = DashboardQuery & Related;

const within = (field: string, range: DayRange | null): Criteria | null =>
  range && { field, comparator: "between", value: [range.from, range.to] };

/** The report behind one number: the dashboard has no arithmetic or query of its own. */
function reportOf(
  query: Measured,
  range: DayRange | null,
  grouping: readonly ReportGroup[],
  columns: readonly string[] = [],
  others: readonly (DashboardMeasure | undefined)[] = [],
): ReportInput {
  return {
    name: "",
    description: "",
    folder: "",
    module: query.module,
    columns,
    criteria: allOf(query.criteria, within(query.dateField, range)),
    grouping,
    aggregates: [query.measure, ...others].flatMap((measure) =>
      !measure || measure.function === "count" ? [] : [measure],
    ),
    sort: null,
    ...(query.related ? { related: query.related } : {}),
    ...(query.quickViewId ? { quickViewId: query.quickViewId } : {}),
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

const measureInfo = (
  query: Pick<DashboardQuery, "measure">,
  result: ReportResult,
): MeasureInfo => ({
  function: query.measure.function,
  field: query.measure.function === "count" ? null : (result.aggregates[0]?.field ?? null),
});
/** A dropped field or filter would turn the number into the answer to another question. */
const isRestricted = (result: ReportResult) =>
  result.notes.some((note) =>
    ["hiddenFields", "hiddenFilter", "quickViewUnavailable"].includes(note),
  );
const moneyOf = (infos: readonly (MeasureInfo | undefined)[], result: ReportResult) =>
  infos.some((info) => info?.field?.dataType === "currency") ? result.currency : null;

/** An unusual week is a fiscal one; detectors store it as a plain week. */
const fiscalWeeks = <T extends DashboardComponent>(component: T): T =>
  component.type === "anomaly" && component.grouping?.unit === "week"
    ? { ...component, grouping: { ...component.grouping, unit: "fiscal_week" } }
    : component;
/** Days of a changed fiscal year can fall into one period, which is then shown once. */
const comparedStarts = (
  { unit, values }: Extract<DashboardComparison, { by: "time" }>,
  { fiscalYear }: ComputeOptions,
) => [...new Set(values.map((value) => periodStart(value, unit, fiscalYear)))];
/** Takes over module and conditions of the chosen report; null when it is gone. */
async function withReport(
  component: DashboardComponent,
  options: ComputeOptions,
): Promise<(DashboardComponent & Related) | null> {
  if (!component.reportId) return fiscalWeeks(component);
  const report = await options.report(component.reportId);
  // A report moved to another module no longer fits the measure and grouping.
  if (!report || report.joined || report.module !== component.module) return null;
  return {
    ...fiscalWeeks(component),
    criteria: allOf(report.criteria, component.criteria),
    ...(report.related ? { related: report.related } : {}),
    ...(report.quickViewId ? { quickViewId: report.quickViewId } : {}),
  };
}

/** Why a component has nothing to show; every other error is a failure. */
class Unavailable extends Error {
  constructor(readonly reason: Extract<ComponentResult, { state: "unavailable" }>["reason"]) {
    super(reason);
  }
}

type CountedReport = ReportResult & { countPrimary?: PrimaryGroupCounter };
type Run = (
  query: Measured,
  range: DayRange | null,
  grouping?: readonly ReportGroup[],
  others?: readonly (DashboardMeasure | undefined)[],
  from?: ReportSource,
) => Promise<CountedReport>;

function runner(
  service: ReportSource,
  options: ComputeOptions,
  collectPrimaryGroups: boolean,
): Run {
  return async (query, range, grouping = [], others = [], from = service) => {
    let countPrimary: PrimaryGroupCounter | undefined;
    const result = await executeReport(from, reportOf(query, range, grouping, [], others), {
      now: () => options.now,
      timeZone: options.timeZone,
      fiscalYear: options.fiscalYear,
      ownerNames: options.ownerNames,
      limit: 0,
      canViewModule: options.canViewModule,
      ...(options.userId ? { userId: options.userId } : {}),
      ...(collectPrimaryGroups
        ? {
            onPrimaryGroupCounter: (counter) => {
              countPrimary = counter;
            },
          }
        : {}),
    });
    return countPrimary ? { ...result, countPrimary } : result;
  };
}
const usable = <T extends ReportResult>(result: T): T => {
  if (isRestricted(result)) throw new Unavailable("restricted");
  if (result.notes.includes("tooManyRows")) throw new Unavailable("failed");
  return result;
};

/** The grouping of a component, with its categories merged, and a source that knows them. */
async function grouped(service: ReportSource, component: DashboardComponent) {
  const { grouping, categories, module } = component;
  if (!grouping || !categories) return { grouping, source: service };
  const { fields } = await service.getModule(module);
  const field = fields.find((item) => item.apiName === grouping.field);
  // Without the field the engine says that something is hidden.
  if (!field) return { grouping, source: service };
  const derived = categoryField(field, categories);
  return {
    grouping: { ...grouping, field: derived.definition.apiName },
    source: withDerived(service, module, [derived]),
  };
}

async function computeMonitor(
  service: ReportSource,
  component: DashboardComponent,
  options: ComputeOptions,
  current: DayRange | null,
  run: Run,
): Promise<ComponentResult> {
  const range =
    current ??
    dashboardPeriodDays("last_3_months", zonedDay(options.now, options.timeZone)).current;
  const unit = component.grouping?.unit ?? "month";
  // A long period shows its last twelve months, or the quarters they begin.
  const months = [
    // The ends count too: a fiscal quarter may begin in the middle of a month.
    ...new Set(
      [range.from, ...monthsOf(range), range.to].map((day) =>
        periodStart(day, unit, options.fiscalYear),
      ),
    ),
  ].slice(-12);
  const first = months[0] ?? range.from;
  const shown = { from: range.from > first ? range.from : first, to: range.to };
  const results = await Promise.all(
    component.rows.map((row) =>
      options.canViewModule(row.module)
        ? run(row, shown, [{ field: row.dateField, direction: "asc", unit }])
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
          ? amountOf(row.measure, countToShow(group), group.aggregates)
          : emptyAmount(row.measure);
      }),
    };
  });
  if (lines.every((line) => line.hidden)) throw new Unavailable("restricted");
  return {
    id: component.id,
    state: "monitor",
    months,
    ...(unit === "month" ? {} : { unit }),
    lines,
    range: shown,
    currency: await lineCurrency(service, lines),
    ownerNames: {},
  };
}
const lineCurrency = async (
  service: ReportSource,
  lines: readonly { hidden: boolean; measure: MeasureInfo }[],
) =>
  lines.some((line) => line.measure.field?.dataType === "currency")
    ? (await service.getHomeCurrency()).isoCode
    : null;

/** How one line of a comparator is read: once with a grouping, or once per range of days. */
async function comparedBy(
  service: ReportSource,
  component: DashboardComponent,
  row: DashboardQuery,
  options: ComputeOptions,
  current: DayRange | null,
): Promise<{ source: ReportSource; grouping: ReportGroup | null; range: DayRange | null }> {
  const comparison = component.comparison;
  const by = (field: string, source = service) => ({
    source,
    grouping: { field, direction: "asc" } as const,
    range: current,
  });
  switch (comparison?.by) {
    case "users":
      return by("Owner");
    case "roles": {
      const roles = await options.roles?.();
      return by(
        ROLE_FIELD,
        withDerived(service, row.module, [roleField(roles?.of ?? new Map<string, string>())]),
      );
    }
    case "picklist":
      return by(comparison.field);
    case "time": {
      const starts = comparedStarts(comparison, options).sort();
      const last = starts.at(-1) as string;
      return {
        source: service,
        grouping: { field: row.dateField, direction: "asc", unit: comparison.unit },
        range: {
          from: starts[0] as string,
          to: addDays(nextPeriodStart(last, comparison.unit, options.fiscalYear), -1),
        },
      };
    }
    default:
      return { source: service, grouping: null, range: null };
  }
}

async function computeComparator(
  service: ReportSource,
  component: DashboardComponent,
  options: ComputeOptions,
  current: DayRange | null,
  run: Run,
): Promise<ComponentResult> {
  const { comparison } = component;
  if (!comparison) throw new Unavailable("failed");
  const columns: ComparedColumn[] = [];
  let field: Extract<ComponentResult, { state: "comparator" }>["field"] = null;
  if (comparison.by === "custom")
    for (const [index, range] of comparison.values.entries())
      columns.push({ key: String(index), name: null, range });
  else if (comparison.by === "time")
    for (const key of comparedStarts(comparison, options)) columns.push({ key, name: null });
  else if (comparison.by === "picklist") {
    const { fields } = await service.getModule(component.module);
    const found = fields.find((item) => item.apiName === comparison.field);
    if (!found || !options.canViewModule(component.module)) throw new Unavailable("restricted");
    field = { module: component.module, field: found };
    for (const value of comparison.values) columns.push({ key: value, name: null });
  } else {
    const role = comparison.by === "roles";
    const names = role ? (await options.roles?.())?.names : options.ownerNames;
    for (const value of comparison.values)
      columns.push({ key: value, name: names?.get(value) ?? null, ...(role ? { role } : {}) });
  }
  const lines = await Promise.all(
    component.rows.map(async (row): Promise<ComparedLine> => {
      const line = { title: row.title, module: row.module };
      const hidden = {
        ...line,
        measure: { function: row.measure.function, field: null },
        cells: columns.map(() => ({ count: 0, amount: null })),
        hidden: true,
      };
      if (!options.canViewModule(row.module)) return hidden;
      const plan = await comparedBy(service, component, row, options, current);
      const results = await Promise.all(
        plan.grouping
          ? [run(row, plan.range, [plan.grouping], [], plan.source)]
          : columns.map((column) => run(row, column.range ?? null)),
      );
      const [result] = results;
      if (!result || results.some(isRestricted)) return hidden;
      const byKey = new Map(result.groups.map((group) => [group.key, group]));
      return {
        ...line,
        hidden: false,
        measure: measureInfo(row, result),
        cells: columns.map((column, index) => {
          const whole = results[index];
          const cell = plan.grouping
            ? byKey.get(column.key)
            : whole && { count: countToShow(whole), aggregates: whole.totals };
          return cell
            ? {
                count: countToShow(cell),
                amount: amountOf(row.measure, countToShow(cell), cell.aggregates),
              }
            : { count: 0, amount: emptyAmount(row.measure) };
        }),
      };
    }),
  );
  if (lines.every((line) => line.hidden)) throw new Unavailable("restricted");
  return {
    id: component.id,
    state: "comparator",
    by: comparison.by,
    unit: comparison.by === "time" ? comparison.unit : null,
    field,
    columns,
    lines,
    range: comparison.by === "time" || comparison.by === "custom" ? null : current,
    currency: await lineCurrency(service, lines),
    ownerNames: {},
  };
}

const CREATED = "Created_Time";
/** The ways of every matching record this person may read through the values of a picklist. */
async function readStages(
  service: ReportSource,
  component: DashboardComponent,
  options: ComputeOptions,
  range: DayRange | null,
) {
  const { stages, module } = component;
  if (!stages) throw new Unavailable("failed");
  const [{ fields }, changes, result] = await Promise.all([
    service.getModule(module),
    options.changes?.(module, stages.field),
    executeReport(service, reportOf(component, range, [], [stages.field, CREATED]), {
      now: () => options.now,
      timeZone: options.timeZone,
      fiscalYear: options.fiscalYear,
      ownerNames: options.ownerNames,
      limit: Number.MAX_SAFE_INTEGER,
      canViewModule: options.canViewModule,
      ...(options.userId ? { userId: options.userId } : {}),
    }),
  ]);
  const field = fields.find((item) => item.apiName === stages.field);
  if (isRestricted(result) || !field) throw new Unavailable("restricted");
  const rows =
    result.primaryCount === undefined
      ? result.rows
      : [...new Map(result.rows.map((row) => [row.id, row])).values()];
  const records = rows.map(({ id, values: [stage, created] }) => {
    const known = changes?.get(id);
    return {
      id,
      complete: known?.complete === true,
      visits: stageVisits(
        { id, stage: typeof stage === "string" ? stage : null, created: String(created) },
        known,
      ),
    };
  });
  return { stages, field, records, offered: (field.picklist ?? []).map((o) => o.storedValue) };
}

const MAX_SERIES = 10;
async function computeAnomaly(
  component: DashboardComponent,
  options: ComputeOptions,
  current: DayRange | null,
  run: Run,
): Promise<ComponentResult> {
  const { grouping, ratio, split, measure } = component;
  const unit = grouping?.unit;
  if (!grouping || !unit) throw new Unavailable("failed");
  if (ratio && !options.canViewModule(ratio.module)) throw new Unavailable("forbidden");
  const today = zonedDay(options.now, options.timeZone);
  const before = current && {
    from: periodsBefore(current.from, unit, HISTORY_PERIODS, options.fiscalYear),
    to: addDays(current.from, -1),
  };
  const read = async (query: Measured, others: readonly ReportGroup[] = []) => {
    const dates: ReportGroup = { field: query.dateField, direction: "asc", unit };
    const [shown, history] = await Promise.all([
      run(query, current, [...others, dates]),
      before && run(query, before, [...others, dates]),
    ]);
    return { shown: usable(shown), history: history && usable(history) };
  };
  const base = await read(component);
  const below = ratio && (await read(ratio));
  const spec = {
    unit,
    fiscalYear: options.fiscalYear,
    start: current?.from ?? null,
    end: current && current.to < today ? current.to : today,
    empty: emptyAmount(measure),
    grows: adds(measure),
    floor: measure.function === "count" ? 0 : null,
  };
  const pointsOf = (which: "shown" | "history") => {
    const above = toPoints(measure, base[which]?.groups ?? []);
    return below && ratio
      ? ratioPoints(above, toPoints(ratio.measure, below[which]?.groups ?? []), {
          above: emptyAmount(measure),
          below: emptyAmount(ratio.measure),
        })
      : above;
  };
  const { points, bands, rest } = anomalyPoints(pointsOf("history"), pointsOf("shown"), {
    ...spec,
    countPrimary: base.shown.countPrimary,
    countMeasure: measure.function === "count",
    // A ratio can fall again while its period runs.
    ...(ratio ? { empty: null, grows: false } : {}),
  });
  const info = measureInfo(component, base.shown);
  const total = amountOf(measure, countToShow(base.shown), base.shown.totals);
  let series: {
    split: NonNullable<ReportResult["grouping"][number]>;
    list: AnomalySeries[];
    hidden: number;
  } | null = null;
  let ownerNames: ReportResult["ownerNames"] = {};
  if (split) {
    const parts = await read(component, [split]);
    const [by] = parts.shown.grouping;
    if (!by) throw new Unavailable("restricted");
    const earlier = new Map(parts.history?.groups.map((node) => [node.key, node.groups]));
    const amount = (node: ReportGroupNode) =>
      amountOf(measure, countToShow(node), node.aggregates) ?? Number.NEGATIVE_INFINITY;
    const kept = [...parts.shown.groups].sort((a, b) => amount(b) - amount(a)).slice(0, MAX_SERIES);
    const list = kept.map((node): AnomalySeries => {
      const own = anomalyPoints(
        toPoints(measure, earlier.get(node.key) ?? []),
        toPoints(measure, node.groups),
        spec,
      );
      // Every line has the periods of the whole chart, also those before its first record.
      const at = new Map(own.points.map((item, index) => [item.key, index]));
      return {
        key: node.key,
        value: node.value,
        points: points.map((item): ChartPoint => {
          const index = at.get(item.key);
          return (
            (index === undefined ? undefined : own.points[index]) ?? {
              key: item.key,
              value: item.value,
              count: 0,
              amount: spec.empty,
            }
          );
        }),
        bands: points.map((item) => own.bands[at.get(item.key) ?? -1] ?? null),
      };
    });
    series = { split: by, list, hidden: parts.shown.groups.length - kept.length };
    const shown = new Set(list.map((item) => String(item.value)));
    ownerNames = Object.fromEntries(
      Object.entries(parts.shown.ownerNames).filter(([user]) => shown.has(user)),
    );
  }
  return {
    id: component.id,
    state: "ready",
    module: component.module,
    measure: ratio ? { function: "count", field: null } : info,
    grouping: base.shown.grouping[0] ?? null,
    points,
    count: countToShow(base.shown) + countToShow(below?.shown),
    amount:
      below && ratio
        ? divided(total, amountOf(ratio.measure, countToShow(below.shown), below.shown.totals))
        : total,
    rest,
    bands,
    ...(below && ratio
      ? {
          ratio: [
            { module: component.module, measure: info },
            { module: ratio.module, measure: measureInfo(ratio, below.shown) },
          ],
        }
      : {}),
    ...(series ? { split: series.split, series: series.list, hiddenSeries: series.hidden } : {}),
    previous: null,
    range: current,
    currency: ratio ? null : moneyOf([info], base.shown),
    ownerNames,
  };
}

/** Both numbers and the further measures of a cohort over durations. */
async function computeDurations(
  service: ReportSource,
  component: DashboardComponent & Related,
  options: ComputeOptions,
  current: DayRange | null,
  run: Run,
): Promise<ComponentResult> {
  const { elapsed, against, metrics = [] } = component;
  const { grouping, source } = await grouped(service, component);
  if (!elapsed || !grouping) throw new Unavailable("failed");
  const derived = elapsedField(elapsed, options.timeZone);
  const timed = withDerived(source, component.module, [derived]);
  const duration: ReportGroup = { field: derived.definition.apiName, direction: "asc" };
  const queries = [component, ...(against ? [{ ...component, ...against }] : [])];
  // Rows for everything one of the numbers counts, in the order of the grouping.
  const sets = [component, ...(against ? [against] : []), ...metrics].map((q) => q.criteria);
  const any: Criteria | null = sets.some((set) => set === null)
    ? null
    : sets.length > 1
      ? { groupOperator: "or", group: sets as Criteria[] }
      : (sets[0] ?? null);
  const [every, cells, across, more] = await Promise.all([
    run(
      { ...component, criteria: any, measure: { function: "count" } },
      current,
      [grouping],
      [],
      source,
    ),
    Promise.all(queries.map((query) => run(query, current, [grouping, duration], [], timed))),
    Promise.all(queries.map((query) => run(query, current, [duration], [], timed))),
    Promise.all(
      metrics.map((metric) => run({ ...component, ...metric }, current, [grouping], [], source)),
    ),
  ]);
  for (const result of [every, ...cells, ...across, ...more]) usable(result);
  const main = cells[0];
  if (!main) throw new Unavailable("failed");
  const [by, column] = main.grouping;
  if (!by || !column) throw new Unavailable("restricted");
  const measure = measureInfo(component, main);
  const second = against && cells[1] ? measureInfo(against, cells[1]) : undefined;
  const infos = metrics.map((metric, index) => measureInfo(metric, more[index] as ReportResult));
  const currency = [measure, second, ...infos].some((info) => info?.field?.dataType === "currency")
    ? (await service.getHomeCurrency()).isoCode
    : null;
  return {
    id: component.id,
    state: "cohort",
    module: component.module,
    measure,
    grouping: by,
    breakdown: column,
    ...durationTable(
      {
        every: every.groups,
        cells: cells.map((result) => result.groups),
        across: across.map((result) => result.groups),
        metrics: more.map((result) => result.groups),
      },
      {
        ...component,
        elapsed,
        grouping,
        fiscalYear: options.fiscalYear,
        countPrimary: main.countPrimary,
      },
    ),
    ...(second ? { against: second } : {}),
    metrics: infos,
    count: countToShow(every),
    amount: amountOf(component.measure, countToShow(main), main.totals),
    range: current,
    currency,
    ownerNames: every.ownerNames,
  };
}

/** The records of a conversion that reached each stage. */
function readConversion(
  service: ReportSource,
  component: DashboardComponent,
  options: ComputeOptions,
  range: DayRange | null,
) {
  const { module, conversion, dateField } = component;
  if (!conversion) throw new Unavailable("failed");
  const input = { module, criteria: allOf(component.criteria, within(dateField, range)) };
  return reachedStages(input, conversion.stages, async (name, criteria, columns) =>
    usable(
      await executeReport(
        service,
        reportOf({ ...component, module: name, criteria }, null, [], columns),
        {
          now: () => options.now,
          timeZone: options.timeZone,
          fiscalYear: options.fiscalYear,
          limit: Number.MAX_SAFE_INTEGER,
          canViewModule: options.canViewModule,
          ...(options.userId ? { userId: options.userId } : {}),
        },
      ),
    ),
  );
}
async function computeConversion(
  service: ReportSource,
  component: DashboardComponent,
  options: ComputeOptions,
  current: DayRange | null,
  run: Run,
): Promise<ComponentResult> {
  const { conversion, module } = component;
  const reached = await readConversion(service, component, options, current);
  const { grouping, source } = await grouped(service, component);
  const by = grouping ? [grouping] : [];
  const results = await Promise.all(
    reached.map((ids) => run(component, current, by, [], onlyReached(source, module, ids))),
  );
  for (const result of results) usable(result);
  const first = results[0] as ReportResult;
  const totals = results.map(countToShow);
  return {
    id: component.id,
    state: "conversion",
    module,
    grouping: first.grouping[0] ?? null,
    stages: [conversion?.first ?? "", ...(conversion?.stages ?? []).map(({ name }) => name)],
    rows: grouping
      ? conversionRows(
          first.groups,
          results.map(({ groups }) => groups),
        )
      : [{ key: null, value: null, counts: totals }],
    totals,
    range: current,
    currency: null,
    ownerNames: first.ownerNames,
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
  if (stored.pending) return unavailable("notYet");
  try {
    const component = await withReport(stored, options);
    if (!component) return unavailable("reportMissing");
    const several = component.type === "monitor" || component.type === "comparator";
    if (!several && !componentModules(component).every(options.canViewModule))
      return unavailable("forbidden");
    const { current, previous } = rangesOf(component, options);
    const run = runner(service, options, component.limit !== null || component.type === "anomaly");

    if (component.type === "monitor")
      return await computeMonitor(service, component, options, current, run);
    if (component.type === "comparator")
      return await computeComparator(service, component, options, current, run);
    if (component.type === "stage") {
      const { stages, field, records, offered } = await readStages(
        service,
        component,
        options,
        current,
      );
      return {
        id,
        state: "stage",
        module: component.module,
        field,
        summary: summarizeStages(records, offered, stages, options.now),
        range: current,
        currency: null,
        ownerNames: {},
      };
    }
    if (component.type === "anomaly") return await computeAnomaly(component, options, current, run);
    if (component.type === "cohort" && component.elapsed)
      return await computeDurations(service, component, options, current, run);

    if (component.type === "conversion")
      return await computeConversion(service, component, options, current, run);

    const { breakdown, second, size } = component;
    if (component.grouping && breakdown) {
      const [result, across] = await Promise.all([
        run(component, current, [component.grouping, breakdown]),
        run(component, current, [breakdown]),
      ]);
      usable(result);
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
          grouping: component.grouping,
          breakdown,
          calendar: component.type !== "cohort",
          fiscalYear: options.fiscalYear,
          countPrimary: result.countPrimary,
        }),
        count: countToShow(result),
        amount: amountOf(component.measure, countToShow(result), result.totals),
        range: current,
        currency: moneyOf([measure], result),
        ownerNames: result.ownerNames,
      };
    }
    const { grouping, source } = await grouped(service, component);
    const [result, before] = await Promise.all([
      run(component, current, grouping ? [grouping] : [], [second, size], source),
      component.compare && previous
        ? run(component, previous, grouping ? [grouping] : [], [], source)
        : null,
    ]);
    usable(result);
    const { points, rest } = chartPoints(
      result.groups,
      // A group without records has no place between two measures.
      { ...component, grouping: second ? null : grouping },
      options.fiscalYear,
      result.countPrimary,
    );
    const byKey = new Map(result.groups.map((group) => [group.key, group]));
    const beside = (measure: DashboardMeasure, skipped: number) => ({
      measure: {
        function: measure.function,
        field: measure.function === "count" ? null : (result.aggregates[skipped]?.field ?? null),
      },
      amounts: points.map((point) =>
        amountOf(measure, point.count, (byKey.get(point.key)?.aggregates ?? []).slice(skipped)),
      ),
    });
    const counted = (list: readonly (DashboardMeasure | undefined)[]) =>
      list.filter((measure) => measure && measure.function !== "count").length;
    const horizontal = second && beside(second, counted([component.measure]));
    const sizes = size && beside(size, counted([component.measure, second]));
    const measure = measureInfo(component, result);
    const names = new Set(points.map((point) => String(point.value)));
    return {
      id,
      state: "ready",
      module: component.module,
      measure,
      grouping: result.grouping[0] ?? null,
      points,
      count: countToShow(result),
      amount: amountOf(component.measure, countToShow(result), result.totals),
      rest,
      ...(horizontal ? { second: horizontal } : {}),
      ...(sizes ? { size: sizes } : {}),
      ...(before && grouping
        ? {
            before: points.map(({ key }) => {
              const node = before.groups.find((group) => group.key === key);
              return node
                ? amountOf(component.measure, countToShow(node), node.aggregates)
                : emptyAmount(component.measure);
            }),
          }
        : {}),
      previous:
        before && previous
          ? {
              range: previous,
              count: countToShow(before),
              amount: amountOf(component.measure, countToShow(before), before.totals),
            }
          : null,
      range: current,
      currency: moneyOf([measure, horizontal?.measure, sizes?.measure], result),
      ownerNames: Object.fromEntries(
        Object.entries(result.ownerNames).filter(([user]) => names.has(user)),
      ),
    };
  } catch (error) {
    if (error instanceof Unavailable) return unavailable(error.reason);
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
export function nameField(module: string, visible: ReadonlySet<string>): string | undefined {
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
    Partner_Companies: "Partner_Company_Name",
    Partner_Contacts: "Full_Name",
    Deal_Registrations: "Registration_Name",
    Projects: "Project_Name",
    Project_Milestones: "Milestone_Name",
  }[module];
  return [own, ...NAME_FIELDS].find((field) => field && visible.has(field));
}
export const LISTED_RECORDS = 2000;

const ENTERED_FIELD = "Stage_Entered_Time";
const STAYED_FIELD = "Stage_Duration_Calendar_Days";
/** One row per stay in a stage, so that the list has as many rows as the element counts. */
async function stageRows(
  service: ReportSource,
  component: DashboardComponent,
  request: RecordsRequest,
  options: ComputeOptions,
  range: DayRange | null,
) {
  const { stages, field, records, offered } = await readStages(service, component, options, range);
  const targets = [...stages.won, ...stages.lost];
  const wanted = (visit: StageVisit) =>
    request.breakdown === "outside"
      ? !visit.left && (visit.stage === null || ![...offered, ...targets].includes(visit.stage))
      : (request.group === undefined || visit.stage === request.group) &&
        matchesStage(visit, request.breakdown ?? undefined, stages, options.now);
  const visits = new Map(records.map((item) => [item.id, item.visits.filter(wanted)]));
  const derived = [
    { ...derivedDefinition(ENTERED_FIELD, "Entered Stage On", "datetime") },
    { ...derivedDefinition(STAYED_FIELD, "Stage Duration (Calendar Days)", "integer") },
  ].map((definition) => ({
    definition,
    needs: [field.apiName, CREATED],
    value: (record: { fields: Readonly<Record<string, unknown>> }) =>
      (record.fields[definition.apiName] ?? null) as string | number | null,
  }));
  return {
    columns: [field.apiName, ENTERED_FIELD, STAYED_FIELD],
    source: withDerived(service, component.module, derived, (record) =>
      (visits.get(record.id) ?? []).map((visit) => ({
        ...record,
        fields: {
          ...record.fields,
          [ENTERED_FIELD]: visit.entered,
          [STAYED_FIELD]: Math.floor(visitDays(visit, options.now)),
        },
      })),
    ),
  };
}

/** The groups an element lies in, from the outermost one. */
interface Place {
  source: ReportSource;
  range: DayRange | null;
  grouping: readonly ReportGroup[];
  path: readonly (string | null)[];
  columns?: readonly string[];
}
async function placeOf(
  service: ReportSource,
  component: DashboardComponent,
  query: DashboardQuery,
  request: RecordsRequest,
  options: ComputeOptions,
): Promise<Place | null> {
  const ranges = rangesOf(component, options);
  const range = request.previous ? ranges.previous : ranges.current;
  const { group } = request;
  const all = { source: service, range, grouping: [], path: [] };
  if (component.type === "stage")
    return { ...all, ...(await stageRows(service, component, request, options, range)) };
  if (component.type === "monitor")
    return group === undefined
      ? all
      : {
          ...all,
          grouping: [
            {
              field: query.dateField,
              direction: "asc",
              unit: component.grouping?.unit ?? "month",
            },
          ],
          path: [group],
        };
  if (component.type === "comparator") {
    if (group === undefined || group === null) return null;
    const { comparison } = component;
    if (comparison?.by === "custom") {
      const chosen = comparison.values[Number(group)];
      return chosen ? { ...all, range: chosen } : null;
    }
    const plan = await comparedBy(service, component, query, options, range);
    return plan.grouping && { ...plan, grouping: [plan.grouping], path: [group] };
  }
  if (component.type === "conversion") {
    const reached = (await readConversion(service, component, options, range))[request.row ?? 0];
    if (!reached) return null;
    const { grouping, source } = await grouped(service, component);
    const stage = { ...all, source: onlyReached(source, component.module, reached) };
    return group === undefined || !grouping
      ? stage
      : { ...stage, grouping: [grouping], path: [group] };
  }
  if (group === undefined || !component.grouping) return all;
  const merged = await grouped(service, component);
  const by = merged.grouping as ReportGroup;
  const one = { ...all, source: merged.source, grouping: [by], path: [group] };
  if (request.breakdown === undefined) return one;
  const path = [group, request.breakdown];
  if (component.elapsed) {
    const derived = elapsedField(component.elapsed, options.timeZone);
    return {
      ...one,
      source: withDerived(merged.source, component.module, [derived]),
      grouping: [by, { field: derived.definition.apiName, direction: "asc" }],
      path,
    };
  }
  const inner = component.breakdown ?? component.split;
  return inner ? { ...one, grouping: [by, inner], path } : one;
}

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
  const query: Measured | undefined =
    component.type === "monitor" || component.type === "comparator"
      ? component.rows[request.row ?? 0]
      : component;
  if (!query || component.pending) return null;
  const modules =
    component.type === "conversion" ? componentModules(component) : reportModules(query);
  if (!modules.every(options.canViewModule)) return null;
  let place: Place | null;
  try {
    place = await placeOf(service, component, query, request, options);
  } catch (error) {
    if (error instanceof Unavailable) return null;
    throw error;
  }
  if (!place) return null;
  const { source, range, grouping, path } = place;
  const namesIn = async (module: string) =>
    new Set((await source.getModule(module)).fields.map((f) => f.apiName));
  const visible = await namesIn(query.module);
  const name = nameField(query.module, visible);
  // Rows of one record differ in their related record, so that one is named too.
  const related = await Promise.all(
    (query.related ?? []).map(async (relation) => {
      if (relation.type === "subform") return [];
      const there = await namesIn(relation.module);
      const links = REPORT_JOIN_LINKS[relation.module]?.filter((link) => link !== relation.link);
      const shown = links ?? [nameField(relation.module, there) ?? ""];
      return shown
        .filter((field) => there.has(field))
        .map((field) => relatedPath(relationKey(relation), field));
    }),
  );
  const { comparison, elapsed } = component;
  const columns = [
    ...new Set(
      [
        name,
        ...(place.columns ?? []),
        component.grouping?.field,
        component.breakdown?.field,
        component.split?.field,
        elapsed?.from,
        elapsed?.to,
        comparison?.by === "picklist" ? comparison.field : undefined,
        ...[query.measure, component.second, component.size].map((measure) =>
          !measure || measure.function === "count" ? undefined : measure.field,
        ),
        query.dateField,
        "Owner",
      ]
        .filter((field): field is string => field !== undefined && visible.has(field))
        .concat(related.flat()),
    ),
  ];
  const result = await executeReport(source, reportOf(query, range, grouping, columns), {
    now: () => options.now,
    timeZone: options.timeZone,
    fiscalYear: options.fiscalYear,
    ownerNames: options.ownerNames,
    limit: Number.MAX_SAFE_INTEGER,
    cover: true,
    canViewModule: options.canViewModule,
    ...(options.userId ? { userId: options.userId } : {}),
  });
  if (isRestricted(result)) return null;
  const none = { start: 0, count: 0, aggregates: [] };
  let group: Pick<ReportGroupNode, "start" | "count" | "primaryCount" | "aggregates"> = {
    start: 0,
    count: result.rowCount,
    ...(result.primaryCount === undefined ? {} : { primaryCount: result.primaryCount }),
    aggregates: result.totals,
  };
  let nodes = result.groups;
  for (const key of path) {
    const node = nodes.find((item) => item.key === key);
    group = node ?? none;
    nodes = node?.groups ?? [];
  }
  return {
    ...result,
    rows: result.rows.slice(group.start, group.start + Math.min(group.count, LISTED_RECORDS)),
    rowCount: group.count,
    ...(result.primaryCount === undefined ? {} : { primaryCount: countToShow(group) }),
    totals: group.aggregates,
    grouping: [],
    groups: [],
  };
}
