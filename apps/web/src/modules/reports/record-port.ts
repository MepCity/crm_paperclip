import type {
  ChangedReadyReport,
  ReportChart,
  ReportDefinition,
  ReportInput,
  ReportUserState,
} from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import {
  criteriaFields,
  linksTo,
  relatedField,
  reportModules,
  splitPath,
} from "@crm/core/definitions/report-relations";
import { ForbiddenError } from "@crm/core/errors";
import type { FiscalYearSettings } from "@crm/core/format";
import { coverValue } from "@crm/core/masking/model";
import {
  CURRENCY_FIELD,
  EXCHANGE_RATE_FIELD,
  type FieldDefinition,
  type FieldValue,
  homeAmount,
  type RecordData,
  type RecordReader,
  type RecordService,
  recordCurrency,
} from "@crm/core/records";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { runActivitySummary } from "./activity-summary";
import { amountOf, chartPoints } from "./chart";
import { computeReport } from "./engine";
import {
  flatRows,
  joinPart,
  readJoinedRows,
  repeatsNumbers,
  splitCriteria,
  withPlainDays,
} from "./join";
import type {
  MeasureInfo,
  ReportChartResult,
  ReportColumn,
  ReportListItem,
  ReportMatrix,
  ReportNote,
  ReportResult,
} from "./port";
import {
  deliveredReport,
  isCloneable,
  isFixed,
  READY_MADE_REPORTS,
  type ReadyMadeReport,
  readyTexts,
  systemFolderOf,
} from "./ready-made";

/** Rows sent to the screen. Counts, groups and totals always cover every record. */
export const SCREEN_ROWS = 2000;
export const EXPORT_ROWS = 50_000;
/** Rows of the preview beside the builder. */
export const PREVIEW_ROWS = 20;
/** Groups a matrix shows side by side. */
export const MAX_MATRIX_COLUMNS = 200;

export interface ReportRunOptions {
  now?: () => Date;
  timeZone?: string;
  /** Decides quarters and years; the calendar year when omitted. */
  fiscalYear?: FiscalYearSettings | undefined;
  ownerNames?: ReadonlyMap<string, string>;
  limit?: number;
  /** The first rows only, everything else counted over them. */
  preview?: boolean;
  chart?: ReportChart | null;
  /** Who asks, for conditions on "the current user" of a related record. */
  userId?: string;
  /** Profile gate. A report over a module this person may not open does not run at all. */
  canViewModule?: (module: string) => boolean;
  /** Covers what the person may see as well, so that showing it is a step of its own (ADR 0053). */
  cover?: boolean;
}

/** What a report needs from the record service. */
export type ReportSource = Pick<RecordService, "getModule" | "getHomeCurrency"> & RecordReader;

const countLeaves = (nodes: ReportResult["groups"]): number =>
  nodes.reduce((sum, node) => sum + (node.groups.length ? countLeaves(node.groups) : 1), 0);
const present = <T>(value: T | null | undefined): value is T =>
  value !== null && value !== undefined;

/** Null without a chart, and when one of its fields is hidden: another field would mislead. */
function chartFields(chart: ReportChart | null, visible: ReadonlyMap<string, FieldDefinition>) {
  if (!chart) return null;
  const { measure, grouping } = chart;
  const by = visible.get(grouping.field);
  const field = measure.function === "count" ? null : visible.get(measure.field);
  if (!by || field === undefined) return null;
  return {
    measure: { function: measure.function, field } satisfies MeasureInfo,
    grouping: { field: by, unit: grouping.unit ?? null, direction: grouping.direction },
  };
}

/**
 * Reads through the record service, so tenant, record visibility and field permissions stay
 * authoritative. A field this person may not see is left out and the result says so.
 */
export async function executeReport(
  service: ReportSource,
  input: ReportInput & { id?: string },
  options: ReportRunOptions = {},
  readyMade?: Pick<ReadyMadeReport, "input" | "untracked" | "keep" | "mailOnly" | "activities">,
): Promise<ReportResult> {
  if (reportModules(input).some((module) => options.canViewModule?.(module) === false))
    throw new ForbiddenError(undefined, "permission_denied");
  if (readyMade?.activities) {
    const summary = { ...readyMade, activities: readyMade.activities };
    return { ...(await runActivitySummary(service, summary, options)), id: input.id ?? "" };
  }
  const [metadata, ...joined] = await Promise.all([
    service.getModule(input.module),
    ...(input.related ?? []).map((relation) => service.getModule(relation.module)),
  ]);
  const own = new Map(metadata.fields.map((field) => [field.apiName, field]));
  const parts = (input.related ?? []).map((relation, index) =>
    joinPart(relation, joined[index]?.fields ?? []),
  );
  const visible = new Map([
    ...own,
    ...parts.flatMap(({ key, fields }) =>
      [...fields.values()].map((field) => {
        const named = relatedField(key, field);
        return [named.apiName, named] as const;
      }),
    ),
  ]);
  const notes = new Set<ReportNote>();
  const see = (name: string): FieldDefinition | null => {
    const field = visible.get(name) ?? null;
    if (!field) notes.add("hiddenFields");
    return field;
  };
  const columns: ReportColumn[] = input.columns
    .map(see)
    .filter(present)
    .map((field) => ({ label: field.label, field }));
  // A masked value can stand in a column. Grouping, adding up or sorting would tell more of it.
  const readable = new Map([...visible].filter(([, field]) => field.masked?.open !== false));
  const use = (name: string): FieldDefinition | null => (readable.has(name) ? see(name) : see(""));
  const grouping = input.grouping.flatMap((group) => {
    const field = use(group.field);
    return field
      ? [
          {
            field,
            unit: group.unit ?? null,
            direction: group.direction,
            by: group.by,
            axis: group.axis,
          },
        ]
      : [];
  });
  const aggregates = input.aggregates.flatMap((item) => {
    const field = use(item.field);
    return field ? [{ field, function: item.function }] : [];
  });
  const chart = chartFields(options.chart ?? null, readable);
  const sortField = input.sort ? use(input.sort.field) : null;
  // Filtering by a hidden field would reveal its values, so such a report shows nothing.
  // So would joining by a hidden link.
  const hiddenFilter =
    criteriaFields(input.criteria).some((name) => !readable.has(name)) ||
    parts.some(({ relation, fields }) =>
      relation.type === "subform"
        ? !own.get(relation.link)?.subform
        : relation.type === "parent"
          ? !linksTo(own.get(relation.link), relation.module)
          : !linksTo(fields.get(relation.link), input.module),
    );
  if (hiddenFilter) notes.add("hiddenFilter");
  if (readyMade?.untracked.length) notes.add("untracked");

  const now = options.now?.() ?? new Date();
  const paths = [
    ...new Set(
      [
        ...columns.map((column) => column.field),
        ...grouping.map((group) => group.field),
        ...aggregates.map((item) => item.field),
        sortField,
        chart?.grouping.field,
        chart?.measure.field,
      ]
        .filter(present)
        .map((field) => field.apiName),
    ),
  ];
  // Amounts are read with the currency and rate of the record they stand in.
  const subforms = new Set(parts.flatMap((p) => (p.relation.type === "subform" ? [p.key] : [])));
  const beside = (path: string, name: string) => {
    const { relation, field } = splitPath(path);
    // The rows of a subform have the currency of their record.
    if (relation !== null && subforms.has(relation)) return name;
    return path.slice(0, path.length - field.length) + name;
  };
  const moneyPaths = new Set(
    paths.filter((path) => {
      const field = visible.get(path);
      const own = visible.get(beside(path, CURRENCY_FIELD));
      return field?.dataType === "currency" && isReportNumber(field) && own && !own.custom;
    }),
  );
  for (const path of moneyPaths)
    for (const name of [beside(path, CURRENCY_FIELD), beside(path, EXCHANGE_RATE_FIELD)])
      if (!paths.includes(name)) paths.push(name);
  const moneyOf = (record: RecordData, path: string) => ({
    [CURRENCY_FIELD]: record.fields[beside(path, CURRENCY_FIELD)] ?? null,
    [EXCHANGE_RATE_FIELD]: record.fields[beside(path, EXCHANGE_RATE_FIELD)] ?? null,
  });
  const keep = readyMade?.keep;
  const ownerNames = Object.fromEntries(options.ownerNames ?? []);
  const timeZone = options.timeZone ?? DEFAULT_FORMAT.timeZone;
  // Rows a condition or a missing partner may drop, or an order may move, are only known to the end.
  const { rows: rowConditions } = splitCriteria(input.criteria);
  const first =
    options.preview &&
    !sortField &&
    !rowConditions.length &&
    parts.every(({ relation }) => relation.include === "all")
      ? { limit: PREVIEW_ROWS + 1 }
      : {};
  const read = async () => {
    if (hiddenFilter || readyMade?.mailOnly) return [];
    if (!parts.length) {
      const all = await service.readAll(input.module, {
        fields: keep
          ? [...own.keys()]
          : [...new Set([...paths, ...(own.has("All_day") ? ["All_day"] : [])])],
        ...(input.criteria ? { filters: input.criteria } : {}),
        ...first,
      });
      return (keep ? all.filter(keep) : all).map(withPlainDays);
    }
    const { fiscalYear } = options;
    const runtime = { userId: options.userId ?? "", now, timeZone, fiscalYear };
    const { rows, tooMany } = await readJoinedRows(
      service,
      input,
      parts,
      own,
      paths,
      runtime,
      first,
    );
    if (tooMany) notes.add("tooManyRows");
    // A lowest or highest value stays the same however often it stands there.
    const numbers = [...aggregates, ...(chart ? [chart.measure] : [])]
      .filter((item) => item.function === "sum" || item.function === "average")
      .flatMap((item) => item.field?.apiName ?? []);
    if (repeatsNumbers(rows, parts, numbers)) notes.add("repeated");
    return flatRows(rows, parts, paths);
  };
  const order =
    sortField && input.sort ? { field: sortField, direction: input.sort.direction } : null;
  const all = await read();
  const isCut = options.preview === true && all.length > PREVIEW_ROWS;
  const found = isCut
    ? computeReport({
        records: all,
        grouping: [],
        aggregates: [],
        sort: order,
        ownerNames,
        timeZone,
      }).records.slice(0, PREVIEW_ROWS)
    : all;
  const common = {
    records: found,
    ownerNames,
    timeZone,
    fiscalYear: options.fiscalYear,
    amount: (record: RecordData, path: string) => {
      const value = record.fields[path];
      return moneyPaths.has(path) && typeof value === "number"
        ? homeAmount(moneyOf(record, path), value)
        : value;
    },
  };
  const { records, groups, totals } = computeReport({
    ...common,
    grouping,
    aggregates,
    sort: order,
  });
  const rowLevels = grouping.filter(({ axis }) => !axis);
  const columnLevels = grouping.slice(rowLevels.length);
  const groupsOf = (levels: typeof grouping) =>
    computeReport({ ...common, grouping: levels, aggregates, sort: null }).groups;
  const matrix = (): ReportMatrix | null => {
    if (!columnLevels.length) return null;
    const side = groupsOf(columnLevels);
    if (countLeaves(side) > MAX_MATRIX_COLUMNS) {
      notes.add("tooManyColumns");
      return null;
    }
    return {
      columns: side,
      subtotals: rowLevels
        .slice(0, -1)
        .map((_, level) => groupsOf([...rowLevels.slice(0, level + 1), ...columnLevels])),
    };
  };
  const sideBySide = matrix();
  const homeCurrency = async (fields: readonly (FieldDefinition | null)[]) =>
    fields.some((field) => field?.dataType === "currency" && isReportNumber(field))
      ? (await service.getHomeCurrency()).isoCode
      : null;
  const draw = async (): Promise<ReportChartResult["drawing"]> => {
    if (!chart || !options.chart) return null;
    const { measure, grouping: group } = chart;
    const { function: method, field } = measure;
    const drawn = computeReport({
      ...common,
      grouping: [group],
      aggregates: method === "count" || !field ? [] : [{ field, function: method }],
      sort: null,
    });
    return {
      measure,
      grouping: { field: group.field, unit: group.unit },
      ...chartPoints(drawn.groups, options.chart, options.fiscalYear),
      amount: amountOf(options.chart.measure, found.length, drawn.totals),
      currency: await homeCurrency([field]),
    };
  };
  const covers = (field: FieldDefinition | null | undefined) =>
    options.cover === true && field?.masked?.open === true;
  const shown = (field: FieldDefinition | null, value: FieldValue) =>
    field && covers(field) ? coverValue(field, value) : value;
  /** The group of a masked value is named by its mask, and its key says nothing more. */
  const coverGroups = (
    nodes: ReportResult["groups"],
    levels: typeof grouping = grouping,
    depth = 0,
  ): ReportResult["groups"] =>
    nodes.map((node, index) => {
      const level = levels[depth];
      const name = () => {
        // The cells of a matrix find their heading by this key, so it is the same in every row.
        if (level?.axis !== "column") return `masked:${index}`;
        const known = sideNames.get(level.field.apiName) ?? new Map<string | null, string>();
        sideNames.set(level.field.apiName, known);
        if (!known.has(node.key)) known.set(node.key, `masked:${known.size}`);
        return known.get(node.key) as string;
      };
      return {
        ...node,
        ...(covers(level?.field) && node.key !== null
          ? { key: name(), value: shown(level?.field ?? null, node.value) }
          : {}),
        groups: coverGroups(node.groups, levels, depth + 1),
      };
    });
  const sideNames = new Map<string, Map<string | null, string>>();
  const covered = [...columns, ...grouping].some(({ field }) => covers(field));
  const drawing = options.chart ? await draw() : null;
  const shownNumbers = [
    ...columns.map((column) => column.field),
    ...aggregates.map((a) => a.field),
  ];
  return {
    id: input.id ?? "",
    name: input.name,
    description: input.description,
    module: input.module,
    relations: parts.map(({ relation, key, fields }) => ({
      key,
      type: relation.type,
      module: relation.module,
      linkField: (relation.type === "child" ? fields : own).get(relation.link) ?? null,
    })),
    systemReport: Boolean(readyMade),
    ...(readyMade?.mailOnly ? { fixed: true } : {}),
    columns: [...columns, ...(readyMade?.untracked ?? []).map((label) => ({ label, field: null }))],
    grouping: grouping.map(({ field, unit, axis }) => ({ field, unit, ...(axis ? { axis } : {}) })),
    aggregates,
    rows: records.slice(0, options.limit ?? SCREEN_ROWS).map((record) => ({
      id: record.id,
      values: [
        ...columns.map(({ field }) => shown(field, record.fields[field?.apiName ?? ""] ?? null)),
        ...(readyMade?.untracked ?? []).map(() => null),
      ],
      ...(moneyPaths.size
        ? {
            currencies: columns.map(({ field }) =>
              field && moneyPaths.has(field.apiName)
                ? (recordCurrency(moneyOf(record, field.apiName)) ?? null)
                : null,
            ),
          }
        : {}),
    })),
    rowCount: records.length,
    groups: covered ? coverGroups(groups) : groups,
    ...(sideBySide
      ? {
          matrix: covered
            ? {
                columns: coverGroups(sideBySide.columns, columnLevels),
                subtotals: sideBySide.subtotals.map((nodes, level) =>
                  coverGroups(nodes, [...rowLevels.slice(0, level + 1), ...columnLevels]),
                ),
              }
            : sideBySide,
        }
      : {}),
    ...(isCut ? { preview: true } : {}),
    totals,
    ownerNames,
    currency: await homeCurrency(shownNumbers),
    timeZone,
    notes: [...notes],
    chart: options.chart
      ? {
          definition: options.chart,
          drawing:
            drawing && covers(drawing.grouping.field)
              ? {
                  ...drawing,
                  points: drawing.points.map((point, index) => ({
                    ...point,
                    ...(point.key === null
                      ? {}
                      : {
                          key: `masked:${index}`,
                          value: shown(drawing.grouping.field, point.value),
                        }),
                  })),
                }
              : drawing,
        }
      : null,
    ...(covered ? { covered } : {}),
    updatedAt: now.toISOString(),
  };
}

export interface ReportViewer {
  userId: string;
  admin: boolean;
  canManage: boolean;
}

const folderOf = (folder: string) => {
  const systemFolder = systemFolderOf(folder);
  return { folder: systemFolder ? "" : folder, systemFolder };
};
/** The list as one person sees it, with their favourites and last views. */
export function listItems(
  saved: readonly ReportDefinition[],
  deleted: readonly ReportDefinition[],
  states: readonly ReportUserState[],
  names: ReadonlyMap<string, string>,
  viewer: ReportViewer,
  canViewModule: (module: string) => boolean,
  /** The ready-made reports somebody changed, moved or deleted. */
  changed: readonly ChangedReadyReport[] = [],
  /** Whether what a ready-made report needs is there. */
  has: (need: NonNullable<ReadyMadeReport["needs"]>) => boolean = () => false,
): ReportListItem[] {
  const open = (report: ReportInput) => reportModules(report).every(canViewModule);
  const stateOf = new Map(states.map((state) => [state.reportId, state]));
  const personal = (id: string) => ({
    favorite: stateOf.get(id)?.favorite ?? false,
    lastViewedAt: stateOf.get(id)?.viewedAt ?? null,
  });
  const own = (definition: ReportDefinition, removed: boolean): ReportListItem => ({
    id: definition.id,
    name: definition.name,
    description: definition.description,
    ...folderOf(definition.folder),
    module: definition.module,
    createdBy: {
      id: definition.createdBy,
      name: names.get(definition.createdBy) ?? definition.createdBy,
    },
    ...personal(definition.id),
    deleted: removed,
    canManage: viewer.canManage && (viewer.admin || definition.createdBy === viewer.userId),
    canEdit: viewer.canManage && (viewer.admin || definition.createdBy === viewer.userId),
    canClone: viewer.canManage && !removed,
    canChart:
      !removed && viewer.canManage && (viewer.admin || definition.createdBy === viewer.userId),
  });
  const changes = new Map(changed.map((change) => [change.definition.readyId, change]));
  const manages = viewer.canManage && viewer.admin;
  return [
    ...saved.filter(open).map((definition) => own(definition, false)),
    ...deleted.filter(open).map((definition) => own(definition, true)),
    ...READY_MADE_REPORTS.flatMap((report): ReportListItem[] => {
      const { definition, deleted: removed = false } = changes.get(report.id) ?? {};
      const input = definition ?? deliveredReport(report);
      if (!open(input) || (report.needs && !has(report.needs))) return [];
      if (removed && !manages) return [];
      const ready = readyTexts(report.id, input);
      return [
        {
          id: report.id,
          name: input.name,
          description: input.description,
          ...folderOf(input.folder),
          ...(ready ? { ready } : {}),
          module: input.module,
          createdBy: null,
          ...personal(report.id),
          deleted: removed,
          canManage: manages,
          canEdit: manages && isCloneable(report),
          canClone: viewer.canManage && !removed && isCloneable(report),
          canChart: manages && !removed && !isFixed(report),
          ...(report.offList ? { offList: true } : {}),
        },
      ];
    }),
  ];
}
