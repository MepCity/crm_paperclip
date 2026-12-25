import type {
  ChangedReadyReport,
  ReportChart,
  ReportDefinition,
  ReportInput,
  ReportUserState,
} from "@crm/core/definitions";
import {
  categoryField,
  categoryPath,
  categoryValue,
  isCategoryPath,
} from "@crm/core/definitions/report-categories";
import {
  canReportAggregate,
  isReportNumber,
  recordCountField,
  reportCategoryKind,
} from "@crm/core/definitions/report-fields";
import {
  criteriaFields,
  linksTo,
  recordCountModule,
  relatedField,
  reportModules,
  splitPath,
} from "@crm/core/definitions/report-relations";
import { ForbiddenError, NotFoundError } from "@crm/core/errors";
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
import { amountOf, chartPoints, type PrimaryGroupCounter } from "./chart";
import { alignReportGroups, computeReport, periodKey, summarizeReport } from "./engine";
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
  /** Records behind one calendar-quarter point of the stored chart. */
  chartGroup?: { key: string | null };
  /** Who asks, for conditions on "the current user" of a related record. */
  userId?: string;
  /** Profile gate. A report over a module this person may not open does not run at all. */
  canViewModule?: (module: string) => boolean;
  /** Covers what the person may see as well, so that showing it is a step of its own (ADR 0053). */
  cover?: boolean;
  /** Screen masking also applies to distinct counts on channels that show an unmasked value. */
  masksUnique?: (module: string, field: string) => boolean;
  /** Supplies a union count for server-side charts that combine several groups. */
  onPrimaryGroupCounter?: (counter: PrimaryGroupCounter) => void;
}

/** What a report needs from the record service. */
export type ReportSource = Pick<RecordService, "getModule" | "getHomeCurrency"> & RecordReader;

const countLeaves = (nodes: ReportResult["groups"]): number =>
  nodes.reduce((sum, node) => sum + (node.groups.length ? countLeaves(node.groups) : 1), 0);
const present = <T>(value: T | null | undefined): value is T =>
  value !== null && value !== undefined;

function primaryGroupCounter({
  records,
  groups,
}: ReturnType<typeof computeReport>): PrimaryGroupCounter {
  return (keys) => {
    const ids = new Set<string>();
    for (const group of groups) {
      if (!keys.has(group.key)) continue;
      for (let index = group.start; index < group.start + group.count; index++) {
        const record = records[index];
        if (record) ids.add(record.id);
      }
    }
    return ids.size;
  };
}

/** Null without a chart, and when one of its fields is hidden: another field would mislead. */
function chartFields(chart: ReportChart | null, visible: ReadonlyMap<string, FieldDefinition>) {
  if (!chart) return null;
  const { measure, grouping } = chart;
  const by = visible.get(grouping.field);
  const field = measure.function === "count" ? null : visible.get(measure.field);
  if (!by || field === undefined) return null;
  if (field && measure.function !== "count" && !canReportAggregate(field, measure.function))
    return null;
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
  if (input.joined) {
    if (readyMade || options.chart || options.chartGroup)
      throw new ForbiddenError(undefined, "permission_denied");
    return executeJoinedReport(service, input, options, input.joined);
  }
  return executeSingleReport(service, input, options, readyMade);
}

async function executeSingleReport(
  service: ReportSource,
  input: ReportInput & { id?: string },
  options: ReportRunOptions,
  readyMade?: Pick<ReadyMadeReport, "input" | "untracked" | "keep" | "mailOnly" | "activities">,
  onCoveredGroups?: (groups: ReportResult["groups"]) => void,
): Promise<ReportResult> {
  if (reportModules(input).some((module) => options.canViewModule?.(module) === false))
    throw new ForbiddenError(undefined, "permission_denied");
  if (readyMade?.activities) {
    const summary = { ...readyMade, activities: readyMade.activities };
    return { ...(await runActivitySummary(service, summary, options)), id: input.id ?? "" };
  }
  const metadataByModule = new Map(
    await Promise.all(
      reportModules(input).map(
        async (module) => [module, await service.getModule(module)] as const,
      ),
    ),
  );
  const metadata = metadataByModule.get(input.module);
  const own = new Map(metadata?.fields.map((field) => [field.apiName, field]));
  const parts = (input.related ?? []).map((relation) =>
    joinPart(relation, metadataByModule.get(relation.module)?.fields ?? []),
  );
  const byKey = new Map(parts.map((part) => [part.key, part]));
  const sourceFields = (from: string | undefined) => (from ? byKey.get(from)?.fields : own);
  const distinctPrimary = parts.some(({ relation }) => relation.from !== undefined);
  const visible = new Map([
    ...own,
    ...parts.flatMap(({ key, fields }) =>
      [...fields.values()].map((field) => {
        const named = relatedField(key, field);
        return [named.apiName, named] as const;
      }),
    ),
  ]);
  const categoryPaths = new Map(
    (input.categories ?? []).flatMap((category) => {
      const source = visible.get(category.source);
      if (!source || reportCategoryKind(source) !== category.kind) return [];
      const field = categoryField(category, source);
      visible.set(field.apiName, field);
      return [
        [categoryPath(category), { source: category.source, value: categoryValue(category) }],
      ];
    }),
  );
  const countFields = new Map(
    reportModules(input).map((module) => {
      const field = recordCountField(module);
      return [field.apiName, field];
    }),
  );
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
  const countable = (name: string) => {
    if (recordCountModule(name)) return true;
    const { relation, field } = splitPath(name);
    const part = relation ? byKey.get(relation) : undefined;
    return !options.masksUnique?.(
      part?.relation.module ?? input.module,
      part?.relation.type === "subform" ? part.relation.link : field,
    );
  };
  const quarter = options.chartGroup;
  const chartField = options.chart?.grouping;
  const quarterField = chartField?.unit === "calendar_quarter" && readable.get(chartField.field);
  if (quarter && (!quarterField || quarterField.masked))
    throw new ForbiddenError(undefined, "permission_denied");
  const grouping = input.grouping.flatMap((group) => {
    if (quarter && !isCategoryPath(group.field)) return [];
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
    const field = countFields.get(item.field) ?? use(item.field);
    if (
      field &&
      canReportAggregate(field, item.function) &&
      (item.function !== "unique" || countable(item.field))
    )
      return [{ field, function: item.function }];
    notes.add("hiddenFields");
    return [];
  });
  const measure = options.chart?.measure;
  const chart =
    measure?.function === "unique" && !countable(measure.field)
      ? null
      : chartFields(options.chart ?? null, new Map([...readable, ...countFields]));
  const sortField = input.sort ? use(input.sort.field) : null;
  // Filtering by a hidden field would reveal its values, so such a report shows nothing.
  // So would joining by a hidden link.
  const hiddenFilter =
    criteriaFields(input.criteria).some((name) => !readable.has(name)) ||
    parts.some(({ relation, fields }) => {
      const anchor = relation.from ? byKey.get(relation.from) : undefined;
      if (relation.from && anchor?.relation.type !== "child") return true;
      if (relation.type === "subform")
        return !own.get(relation.link)?.subform || own.get(relation.link)?.masked?.open === false;
      const link = (relation.type === "parent" ? sourceFields(relation.from) : fields)?.get(
        relation.link,
      );
      return (
        link?.masked?.open === false ||
        !linksTo(
          link,
          relation.type === "parent" ? relation.module : (anchor?.relation.module ?? input.module),
        )
      );
    });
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
        quarter && quarterField ? quarterField : null,
        chart?.grouping.field,
        chart?.measure.field,
      ]
        .filter(present)
        .flatMap(({ apiName }) => {
          if (countFields.has(apiName)) return [];
          return [categoryPaths.get(apiName)?.source ?? apiName];
        }),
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
  /** Totals and number ranges compare money of any currency in the home currency. */
  const inHomeCurrency = (record: RecordData, path: string) => {
    const value = record.fields[path];
    return moneyPaths.has(path) && typeof value === "number"
      ? homeAmount(moneyOf(record, path), value)
      : value;
  };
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
  let identities: ReturnType<typeof flatRows>["identities"] | undefined;
  const partIndexes = new Map(parts.map(({ key }, index) => [key, index + 1]));
  const moduleIndexes = new Map<string, number[]>([[input.module, [0]]]);
  for (const [index, { relation }] of parts.entries()) {
    if (relation.type === "subform") continue;
    const indexes = moduleIndexes.get(relation.module) ?? [];
    indexes.push(index + 1);
    moduleIndexes.set(relation.module, indexes);
  }
  const moduleIds = (record: RecordData, module: string) => {
    const row = identities?.get(record);
    if (!row) return module === input.module ? [record.id] : [];
    return (moduleIndexes.get(module) ?? []).flatMap((index) => {
      const id = row[index]?.id;
      return id === undefined ? [] : [id];
    });
  };
  const read = async () => {
    if (hiddenFilter || readyMade?.mailOnly) return [];
    if (!parts.length) {
      const all = await service.readAll(input.module, {
        fields: keep
          ? [...own.keys()]
          : [...new Set([...paths, ...(own.has("All_day") ? ["All_day"] : [])])],
        ...(input.criteria ? { filters: input.criteria } : {}),
        ...(input.quickViewId ? { viewId: input.quickViewId } : {}),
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
      .flatMap(({ field }) => (field ? [field.apiName] : []));
    if (repeatsNumbers(rows, parts, numbers)) notes.add("repeated");
    const flattened = flatRows(rows, parts, paths);
    identities = flattened.identities;
    return flattened.records;
  };
  const order =
    sortField && input.sort ? { field: sortField, direction: input.sort.direction } : null;
  const raw = await read().catch((error) => {
    if (!input.quickViewId || !(error instanceof NotFoundError)) throw error;
    notes.add("quickViewUnavailable");
    return [];
  });
  const all = categoryPaths.size
    ? raw.map((record) => {
        const fields = { ...record.fields };
        for (const [path, category] of categoryPaths)
          fields[path] = category.value(inHomeCurrency(record, category.source));
        const derived = { ...record, fields };
        const row = identities?.get(record);
        if (row) identities?.set(derived, row);
        return derived;
      })
    : raw;
  const matching =
    quarter && quarterField
      ? all.filter(
          (record) =>
            periodKey(record.fields[quarterField.apiName], "calendar_quarter", timeZone) ===
            quarter.key,
        )
      : all;
  const isCut = options.preview === true && matching.length > PREVIEW_ROWS;
  const found = isCut
    ? computeReport({
        records: matching,
        grouping: [],
        aggregates: [],
        sort: order,
        ownerNames,
        timeZone,
      }).records.slice(0, PREVIEW_ROWS)
    : matching;
  const common = {
    records: found,
    ownerNames,
    timeZone,
    fiscalYear: options.fiscalYear,
    distinctPrimary,
    moduleIds,
    recordId: (record: RecordData, path: string) => {
      const { relation } = splitPath(path);
      if (relation === null) return record.id;
      const index = partIndexes.get(relation);
      return index === undefined ? null : (identities?.get(record)?.[index]?.id ?? null);
    },
    amount: inHomeCurrency,
  };
  const computed = computeReport({
    ...common,
    grouping,
    aggregates,
    sort: order,
  });
  const { records, groups, totals, primaryCount } = computed;
  if (distinctPrimary) options.onPrimaryGroupCounter?.(primaryGroupCounter(computed));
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
    const definition = options.chart;
    if (!chart || !definition) return null;
    const { measure, grouping: group } = chart;
    const { function: method, field } = measure;
    const measures = method === "count" || !field ? [] : [{ field, function: method }];
    const drawn = computeReport({
      ...common,
      distinctPrimary: false,
      grouping: [group],
      aggregates: measures,
      sort: null,
    });
    return {
      measure,
      grouping: { field: group.field, unit: group.unit },
      ...chartPoints(
        drawn.groups,
        definition,
        options.fiscalYear,
        undefined,
        method === "count" ||
          method === "sum" ||
          method === "average" ||
          (field && recordCountModule(field.apiName))
          ? (keys) => {
              const selected = drawn.groups.flatMap(({ key, start, count }) =>
                keys.has(key) ? drawn.records.slice(start, start + count) : [],
              );
              return amountOf(
                definition.measure,
                selected.length,
                summarizeReport(selected, { ...common, aggregates: measures }),
              );
            }
          : undefined,
      ),
      amount: amountOf(definition.measure, drawn.records.length, drawn.totals),
      currency: method === "unique" ? null : await homeCurrency([field]),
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
  if (covers(grouping[0]?.field)) onCoveredGroups?.(groups);
  const covered = [...columns, ...grouping].some(({ field }) => covers(field));
  const drawing =
    options.chart && !quarter && !notes.has("quickViewUnavailable") ? await draw() : null;
  const counts = aggregates.flatMap(({ field }) => {
    const module = recordCountModule(field.apiName);
    return module ? [{ path: field.apiName, module }] : [];
  });
  const shownNumbers = [
    ...columns.map((column) => column.field),
    ...aggregates.filter((a) => a.function !== "unique").map((a) => a.field),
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
      ...(relation.from ? { from: relation.from } : {}),
      linkField:
        (relation.type === "child" ? fields : sourceFields(relation.from))?.get(relation.link) ??
        null,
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
      ...(counts.length
        ? {
            uniqueRecords: Object.fromEntries(
              counts.map(
                ({ path, module }) =>
                  [path, moduleIds(record, module).length > 0 ? 1 : null] as const,
              ),
            ),
          }
        : {}),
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
    ...(primaryCount === undefined ? {} : { primaryCount }),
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
    chart:
      options.chart && !quarter && !notes.has("quickViewUnavailable")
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
async function executeJoinedReport(
  service: ReportSource,
  input: ReportInput & { id?: string },
  options: ReportRunOptions,
  joined: NonNullable<ReportInput["joined"]>,
): Promise<ReportResult> {
  if (options.canViewModule?.(input.module) === false)
    throw new ForbiddenError(undefined, "permission_denied");
  const limit = options.limit ?? (options.preview ? PREVIEW_ROWS : SCREEN_ROWS);
  const coveredGroups: (ReportResult["groups"] | undefined)[] = [];
  const parts = await Promise.all(
    joined.map(async ({ sourceId: _, ...part }, index) => {
      try {
        return await executeSingleReport(
          service,
          {
            ...part,
            description: "",
            folder: "",
            grouping: input.grouping,
          },
          { ...options, limit },
          undefined,
          (groups) => {
            coveredGroups[index] = groups;
          },
        );
      } catch (error) {
        if (!(error instanceof ForbiddenError)) throw error;
        return null;
      }
    }),
  );
  const first = parts.find((part) => part !== null);
  const grouping = first?.grouping ?? [];
  const { groups, detailCount, rowCount } = alignReportGroups(
    parts,
    grouping[0],
    input.grouping[0]?.direction ?? "asc",
    limit,
    coveredGroups,
  );
  return {
    id: input.id ?? "",
    name: input.name,
    description: input.description,
    module: input.module,
    joined: { parts, groups, detailCount },
    relations: [],
    columns: [],
    grouping,
    aggregates: [],
    rows: [],
    rowCount,
    groups: [],
    totals: [],
    chart: null,
    systemReport: false,
    currency: null,
    notes: [...new Set(parts.flatMap((part) => part?.notes ?? []))],
    ownerNames: first?.ownerNames ?? {},
    timeZone: first?.timeZone ?? options.timeZone ?? DEFAULT_FORMAT.timeZone,
    updatedAt: first?.updatedAt ?? (options.now?.() ?? new Date()).toISOString(),
    covered: parts.some((part) => part?.covered),
    preview: options.preview === true,
  };
}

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
  const open = (report: ReportInput) =>
    report.joined ? canViewModule(report.module) : reportModules(report).every(canViewModule);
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
    ...(definition.joined ? { joined: true } : {}),
    canChart:
      !definition.joined &&
      !removed &&
      viewer.canManage &&
      (viewer.admin || definition.createdBy === viewer.userId),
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
