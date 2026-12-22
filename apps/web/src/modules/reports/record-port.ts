import type { ReportDefinition, ReportInput, ReportUserState } from "@crm/core/definitions";
import { isReportNumber } from "@crm/core/definitions/report-fields";
import type { Criteria, FieldDefinition, RecordData, RecordService } from "@crm/core/records";
import { isAllDayValue } from "@crm/core/records/activities";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { computeReport } from "./engine";
import type { ReportColumn, ReportListItem, ReportNote, ReportResult } from "./port";
import { isCloneable, READY_MADE_REPORTS, type ReadyMadeReport } from "./ready-made";

/** Rows sent to the screen. Counts, groups and totals always cover every record. */
export const SCREEN_ROWS = 2000;
export const EXPORT_ROWS = 50_000;

export interface ReportRunOptions {
  now?: () => Date;
  timeZone?: string;
  ownerNames?: ReadonlyMap<string, string>;
  limit?: number;
}

/** Read every page through the same permission-scoped service as record lists. */
async function readRecords(
  service: RecordService,
  module: string,
  fields: readonly string[],
  criteria: Criteria | null,
): Promise<RecordData[]> {
  const views = await service.listViews(module);
  const viewId = (views.find((view) => view.isDefault) ?? views[0])?.id;
  if (!viewId) throw new Error("Module has no list view");
  // The current adapter applies its optional record-read guard to system-filtered
  // lists. Both lock partitions preserve every readable record, including locked ones.
  const records = new Map<string, RecordData>();
  for (const locked of [false, true])
    for (let page = 1; ; page++) {
      const result = await service.list(module, {
        viewId,
        page,
        perPage: 100,
        systemFilters: { locked: { locked } },
        fields,
        ...(criteria ? { filters: criteria } : {}),
      });
      for (const record of result.records) records.set(record.id, record);
      if (!result.moreRecords) break;
    }
  return [...records.values()];
}

const criteriaFields = (criteria: Criteria): string[] =>
  "group" in criteria ? criteria.group.flatMap(criteriaFields) : [criteria.field];
/** An all-day event has a day and no clock: its value travels as that day. */
function withPlainDays(record: RecordData): RecordData {
  const days = Object.entries(record.fields).filter(
    ([name, value]) => typeof value === "string" && isAllDayValue(record, name),
  );
  if (!days.length) return record;
  const plain = Object.fromEntries(days.map(([name, value]) => [name, String(value).slice(0, 10)]));
  return { ...record, fields: { ...record.fields, ...plain } };
}
const present = <T>(value: T | null | undefined): value is T =>
  value !== null && value !== undefined;

/**
 * Runs through RecordService, so tenant, record visibility and field permissions stay
 * authoritative. A field this person may not see is left out and the result says so.
 */
export async function executeReport(
  service: RecordService,
  input: ReportInput & { id?: string },
  options: ReportRunOptions = {},
  readyMade?: Pick<ReadyMadeReport, "untracked" | "keep">,
): Promise<ReportResult> {
  const metadata = await service.getModule(input.module);
  const visible = new Map(metadata.fields.map((field) => [field.apiName, field]));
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
  const grouping = input.grouping.flatMap((group) => {
    const field = see(group.field);
    return field ? [{ field, unit: group.unit ?? null, direction: group.direction }] : [];
  });
  const aggregates = input.aggregates.flatMap((item) => {
    const field = see(item.field);
    return field ? [{ field, function: item.function }] : [];
  });
  const sortField = input.sort ? see(input.sort.field) : null;
  // Filtering by a hidden field would reveal its values, so such a report shows nothing.
  const hiddenFilter = input.criteria
    ? criteriaFields(input.criteria).some((name) => !visible.has(name))
    : false;
  if (hiddenFilter) notes.add("hiddenFilter");
  if (readyMade?.untracked.length) notes.add("untracked");

  const now = options.now?.() ?? new Date();
  const fields = readyMade?.keep
    ? [...visible.keys()]
    : [
        ...new Set(
          [
            ...columns.map((column) => column.field),
            ...grouping.map((group) => group.field),
            ...aggregates.map((item) => item.field),
            sortField,
          ]
            .filter(present)
            .map((field) => field.apiName)
            .concat(visible.has("All_day") ? ["All_day"] : []),
        ),
      ];
  const all = hiddenFilter ? [] : await readRecords(service, input.module, fields, input.criteria);
  const keep = readyMade?.keep;
  const ownerNames = Object.fromEntries(options.ownerNames ?? []);
  const timeZone = options.timeZone ?? DEFAULT_FORMAT.timeZone;
  const { records, groups, totals } = computeReport({
    records: (keep ? all.filter((record) => keep(record, now, timeZone)) : all).map(withPlainDays),
    grouping,
    aggregates,
    sort: sortField && input.sort ? { field: sortField, direction: input.sort.direction } : null,
    ownerNames,
    timeZone,
  });
  const shownNumbers = [
    ...columns.map((column) => column.field),
    ...aggregates.map((a) => a.field),
  ];
  return {
    id: input.id ?? "",
    name: input.name,
    description: input.description,
    module: input.module,
    systemReport: Boolean(readyMade),
    columns: [...columns, ...(readyMade?.untracked ?? []).map((label) => ({ label, field: null }))],
    grouping: grouping.map(({ field, unit }) => ({ field, unit })),
    aggregates,
    rows: records.slice(0, options.limit ?? SCREEN_ROWS).map((record) => ({
      id: record.id,
      values: [
        ...columns.map((column) => record.fields[column.field?.apiName ?? ""] ?? null),
        ...(readyMade?.untracked ?? []).map(() => null),
      ],
    })),
    rowCount: records.length,
    groups,
    totals,
    ownerNames,
    currency: shownNumbers.some((field) => field?.dataType === "currency" && isReportNumber(field))
      ? (await service.getHomeCurrency()).isoCode
      : null,
    timeZone,
    notes: [...notes],
    updatedAt: now.toISOString(),
  };
}

export interface ReportViewer {
  userId: string;
  admin: boolean;
  canManage: boolean;
}

/** The list as one person sees it, with their favourites and last views. */
export function listItems(
  saved: readonly ReportDefinition[],
  deleted: readonly ReportDefinition[],
  states: readonly ReportUserState[],
  names: ReadonlyMap<string, string>,
  viewer: ReportViewer,
  canViewModule: (module: string) => boolean,
): ReportListItem[] {
  const stateOf = new Map(states.map((state) => [state.reportId, state]));
  const personal = (id: string) => ({
    favorite: stateOf.get(id)?.favorite ?? false,
    lastViewedAt: stateOf.get(id)?.viewedAt ?? null,
  });
  const own = (definition: ReportDefinition, removed: boolean): ReportListItem => ({
    id: definition.id,
    name: definition.name,
    description: definition.description,
    folder: definition.folder,
    systemFolder: null,
    module: definition.module,
    createdBy: {
      id: definition.createdBy,
      name: names.get(definition.createdBy) ?? definition.createdBy,
    },
    ...personal(definition.id),
    deleted: removed,
    canManage: viewer.canManage && (viewer.admin || definition.createdBy === viewer.userId),
    canClone: viewer.canManage && !removed,
  });
  return [
    ...saved.map((definition) => own(definition, false)),
    ...deleted.map((definition) => own(definition, true)),
    ...READY_MADE_REPORTS.map(
      (report): ReportListItem => ({
        id: report.id,
        name: report.input.name,
        description: report.input.description,
        folder: "",
        systemFolder: report.systemFolder,
        module: report.input.module,
        createdBy: null,
        ...personal(report.id),
        deleted: false,
        canManage: false,
        canClone: viewer.canManage && isCloneable(report),
      }),
    ),
  ].filter((item) => canViewModule(item.module));
}
