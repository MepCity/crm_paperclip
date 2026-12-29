import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { recordSettingChanges } from "@crm/core/audit-log";
import {
  type DefinitionResult,
  type JoinedReportPart,
  type ReportChart,
  type ReportInput,
  validateReportChart,
  validateReportDefinition,
} from "@crm/core/definitions";
import { categoryField, categoryPath } from "@crm/core/definitions/report-categories";
import { recordCountField, reportCategoryKind } from "@crm/core/definitions/report-fields";
import {
  criteriaFields,
  isRelatedReportModule,
  REPORT_JOIN_LINKS,
  REPORT_MODULES,
  type ReportRelationOption,
  relatedField,
  relationFields,
  relationKey,
  relationOptions,
  reportFieldNames,
  reportModules,
  splitPath,
} from "@crm/core/definitions/report-relations";
import { openReportFilter, sealReportFilter } from "@crm/core/definitions/runtime";
import { ForbiddenError } from "@crm/core/errors";
import { coveringMasks } from "@crm/core/masking";
import type { Criteria, FieldDefinition } from "@crm/core/records";
import { DEAL_TEAM_FIELD, splitsIn } from "@crm/core/records/deal-team";
import { madeModuleNames } from "@crm/core/records/made";
import { permissionAllows } from "@/lib/access/route-permission";
import { loadUserFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { isQuickFilter, withFilter } from "@/modules/reports/filter";
import type { ReportListItem, ReportResult } from "@/modules/reports/port";
import {
  currentReportId,
  deliveredReport,
  isFixed,
  READY_MADE_REPORTS,
  type ReadyMadeReport,
} from "@/modules/reports/ready-made";
import {
  executeReport,
  listItems,
  type ReportRunOptions,
  type ReportViewer,
} from "@/modules/reports/record-port";
import { reportSchedules } from "@/server/reports/schedules";
import { definitionMetadata, definitionPorts } from "./ports";

export interface ReportAccess extends ReportViewer {
  canExport: boolean;
  canViewModule(module: string): boolean;
  masksUnique(module: string, field: string): boolean;
}

export async function reportAccess(ctx: OrgContext): Promise<ReportAccess> {
  const snapshot = await getAccessSnapshot(ctx);
  const admin = snapshot.profileKind === "administrator";
  const reports = admin ? null : snapshot.permissions.features.reports;
  return {
    userId: ctx.userId,
    admin: ctx.role === "admin",
    canManage: admin || reports?.manage === true,
    canExport: admin || reports?.export === true,
    canViewModule: (module) => permissionAllows(snapshot, { module, action: "view" }),
    masksUnique: (module, field) => coveringMasks(snapshot, module, true).has(field),
  };
}

function unwrap<T>(result: DefinitionResult<T>): T {
  if (!result.ok) throw new Error("Reports unavailable");
  return result.value;
}

type Need = NonNullable<ReadyMadeReport["needs"]>;
/** What this person can see of team selling, for the ready-made reports over it. */
async function teamSelling(ctx: OrgContext): Promise<(need: Need) => boolean> {
  const { fields } = await getRecordService(ctx).getModule("Deals");
  const splits = splitsIn(fields);
  const team = fields.some(({ apiName }) => apiName === DEAL_TEAM_FIELD);
  return (need) => team && (need === "team" || splits.includes(need));
}

export async function listReportItems(ctx: OrgContext): Promise<ReportListItem[]> {
  const { reports } = await definitionPorts();
  const access = await reportAccess(ctx);
  const [saved, deleted, changed, states, names, has] = await Promise.all([
    reports.list(ctx).then(unwrap),
    reports.listDeleted(ctx).then(unwrap),
    reports.changedReady(ctx).then(unwrap),
    reports.states(ctx).then(unwrap),
    userNameMap(ctx),
    access.canViewModule("Deals") ? teamSelling(ctx) : () => false,
  ]);
  const items = listItems(
    saved,
    deleted,
    states,
    names,
    access,
    access.canViewModule,
    changed,
    has,
  );
  const scheduled = await reportSchedules.scheduledIds(ctx).catch(() => new Set<string>());
  return scheduled.size
    ? items.map((item) => (scheduled.has(item.id) ? { ...item, scheduled: true } : item))
    : items;
}

/** Modules a report over `module` can add, as far as this person may open them. */
export async function reportRelations(
  ctx: OrgContext,
  module: string,
): Promise<ReportRelationOption[]> {
  const { canViewModule } = await reportAccess(ctx);
  const service = getRecordService(ctx);
  const names = [
    ...REPORT_MODULES,
    ...Object.keys(REPORT_JOIN_LINKS),
    ...(await madeModuleNames(ctx)),
  ].filter(canViewModule);
  return relationOptions(module, await Promise.all(names.map((name) => service.getModule(name))));
}

/**
 * Whether this person may store the report. It may not name a module or field they cannot see;
 * what the stored copy already named stays, so that a colleague's restriction does not lock it.
 */
export async function mayStoreReport(
  ctx: OrgContext,
  input: ReportInput,
  storedId?: string,
): Promise<boolean> {
  const { canViewModule } = await reportAccess(ctx);
  const modules = reportModules(input);
  if (!modules.every((module) => isRelatedReportModule(module) && canViewModule(module)))
    return false;
  const service = getRecordService(ctx);
  if (input.quickViewId) {
    const views = await service.listViews(input.module);
    if (!views.some(({ id }) => id === input.quickViewId)) {
      const before = storedId ? await storedInput(ctx, storedId) : null;
      if (before?.input.module !== input.module || before.input.quickViewId !== input.quickViewId)
        return false;
    }
  }
  if (!(await mayUseReportCategories(ctx, input))) return false;
  const seen = new Set<string>();
  for (const module of modules)
    for (const { apiName } of (await service.getModule(module)).fields)
      seen.add(`${module} ${apiName}`);
  const hidden = reportFieldNames(input).filter(
    ({ module, field }) => !seen.has(`${module} ${field}`),
  );
  if (!hidden.length) return true;
  const before = storedId ? await storedInput(ctx, storedId) : null;
  if (!before) return false;
  const known = new Set(
    reportFieldNames(before.input).map(({ module, field }) => `${module} ${field}`),
  );
  return hidden.every(({ module, field }) => known.has(`${module} ${field}`));
}

const runOptions = async (ctx: OrgContext, limit?: number): Promise<ReportRunOptions> => {
  const [ownerNames, { timeZone }, { canViewModule, masksUnique }] = await Promise.all([
    userNameMap(ctx),
    loadUserFormat(ctx),
    reportAccess(ctx),
  ]);
  return {
    ownerNames,
    timeZone,
    fiscalYear: ctx.fiscalYear,
    userId: ctx.userId,
    canViewModule,
    masksUnique,
    cover: true,
    ...(limit === undefined ? {} : { limit }),
  };
};

/** Runs a draft or a stored definition with the names and time zone of this organization. */
export async function runReportInput(
  ctx: OrgContext,
  input: ReportInput & { id?: string },
  limit?: number,
  preview = false,
): Promise<ReportResult> {
  const options = await runOptions(ctx, limit);
  return executeReport(getRecordService(ctx), input, preview ? { ...options, preview } : options);
}

const inputOf = (stored: ReportInput): ReportInput => {
  const { name, description, module, columns, criteria, grouping, aggregates } = stored;
  const { sort, folder, related, quickViewId, categories, joined } = stored;
  return {
    ...{ name, description, module, columns, criteria, grouping, aggregates, sort, folder },
    ...(related ? { related } : {}),
    ...(quickViewId ? { quickViewId } : {}),
    ...(categories ? { categories } : {}),
    ...(joined ? { joined } : {}),
  };
};
/** The definition of a ready-made or saved report; null when there is none. */
export async function storedInput(
  ctx: OrgContext,
  id: string,
): Promise<{ input: ReportInput; readyMade?: ReadyMadeReport; revision: number } | null> {
  const wanted = currentReportId(id);
  const readyMade = READY_MADE_REPORTS.find((report) => report.id === wanted);
  if (readyMade?.needs && !(await teamSelling(ctx).catch(() => () => false))(readyMade.needs))
    return null;
  const { reports } = await definitionPorts();
  if (readyMade) {
    const changed = unwrap(await reports.changedReady(ctx)).find(
      ({ definition }) => definition.readyId === wanted,
    );
    if (changed?.deleted) return null;
    const input = changed ? inputOf(changed.definition) : deliveredReport(readyMade);
    return { input, readyMade, revision: changed?.definition.revision ?? 0 };
  }
  const definition = await reports.get(ctx, id);
  if (definition.ok)
    return { input: inputOf(definition.value), revision: definition.value.revision };
  if (definition.error.code === "not_found") return null;
  throw new Error("Reports unavailable");
}

/** The name of a report whose modules this person may open; null for any other. */
export async function readableReportName(ctx: OrgContext, id: string): Promise<string | null> {
  const [stored, access] = await Promise.all([storedInput(ctx, id), reportAccess(ctx)]);
  return stored && reportModules(stored.input).every(access.canViewModule)
    ? stored.input.name
    : null;
}

/** Saved definitions offered by the joined-report picker. */
export async function joinedSources(ctx: OrgContext, module: string) {
  const [{ reports }, access] = await Promise.all([definitionPorts(), reportAccess(ctx)]);
  return unwrap(await reports.list(ctx)).filter(
    (input) =>
      input.module === module && !input.joined && reportModules(input).every(access.canViewModule),
  );
}

/** A missing report returns null. Joined reports apply module access independently to each part. */
export async function runStoredReport(
  ctx: OrgContext,
  id: string,
  {
    limit,
    filter = null,
    chart,
    chartGroup,
    uncovered = false,
  }: {
    limit?: number;
    filter?: Criteria | null;
    /** Undefined: the stored one. Null: none. */
    chart?: ReportChart | null;
    chartGroup?: ReportRunOptions["chartGroup"];
    /** With the masked values this person may see; the audit log notes it. */
    uncovered?: boolean;
  } = {},
): Promise<ReportResult | null> {
  const stored = await storedInput(ctx, id);
  if (!stored) return null;
  if (stored.input.joined && (filter || chart || chartGroup)) return null;
  const drawn = stored.input.joined
    ? null
    : chart === undefined
      ? unwrap(await (await definitionPorts()).reports.chart(ctx, id))
      : chart;
  if (chartGroup && drawn?.grouping.unit !== "calendar_quarter") return null;
  if (uncovered)
    // Before the values leave, so that nothing is shown without a trace.
    await recordSettingChanges(ctx, [
      {
        area: "field_masking",
        action: "revealed",
        module: stored.input.module,
        targetId: id,
        targetName: stored.input.name,
      },
    ]);
  return executeReport(
    getRecordService(ctx),
    { ...withFilter(stored.input, filter), id },
    {
      ...(await runOptions(ctx, limit)),
      chart: drawn,
      cover: !uncovered,
      ...(chartGroup ? { chartGroup } : {}),
    },
    stored.readyMade,
  );
}

/** Every field of the report's modules this person may see, named as the report names it. */
async function readableReportFields(
  ctx: OrgContext,
  input: Pick<ReportInput, "module" | "related">,
  requireAll = true,
) {
  const { canViewModule } = await reportAccess(ctx);
  if (requireAll && !reportModules(input).every(canViewModule))
    throw new ForbiddenError(undefined, "permission_denied");
  const service = getRecordService(ctx);
  const [own, ...related] = await Promise.all([
    canViewModule(input.module)
      ? service.getModule(input.module).then((module) => module.fields)
      : [],
    ...(input.related ?? [])
      .filter(({ module }) => canViewModule(module))
      .map(async (relation) =>
        relationFields(relation, (await service.getModule(relation.module)).fields).map((field) =>
          relatedField(relationKey(relation), field),
        ),
      ),
  ]);
  return [...(own ?? []), ...related.flat()];
}

function visibleCategories(input: ReportInput, fields: readonly FieldDefinition[]) {
  const byName = new Map(fields.map((field) => [field.apiName, field]));
  return (input.categories ?? []).flatMap((category) => {
    const source = byName.get(category.source);
    return source && reportCategoryKind(source) === category.kind ? [{ category, source }] : [];
  });
}

export async function mayUseReportCategories(ctx: OrgContext, input: ReportInput) {
  if (!input.categories?.length) return true;
  return (
    visibleCategories(input, await readableReportFields(ctx, input)).length ===
    input.categories.length
  );
}

export async function editableJoinedPart(ctx: OrgContext, part: JoinedReportPart) {
  const names = criteriaFields(part.criteria);
  if (!names.length) return part;
  const fields = await readableReportFields(ctx, part, false);
  const visible = new Set(fields.filter((field) => !field.masked).map(({ apiName }) => apiName));
  return names.every((name) => visible.has(name))
    ? part
    : { ...part, criteria: null, sealedCriteria: sealReportFilter(ctx, part) };
}

/** Only authenticated editor snapshots may carry criteria the writer cannot read. */
export function openJoinedFilters(ctx: OrgContext, input: ReportInput) {
  if (!input?.joined) return input;
  if (!Array.isArray(input.joined) || input.joined.length < 2 || input.joined.length > 3)
    throw { definitionCode: "validation" };
  return {
    ...input,
    joined: input.joined.map((part) => {
      if (!part || typeof part !== "object") throw { definitionCode: "validation" };
      const { sealedCriteria, ...plain } = part;
      if (sealedCriteria === undefined) return plain;
      if (
        typeof sealedCriteria !== "string" ||
        plain.criteria !== null ||
        plain.module !== input.module
      )
        throw { definitionCode: "validation" };
      return { ...plain, criteria: openReportFilter(ctx, part, sealedCriteria) };
    }),
  };
}

/** Category definitions contain their source's values and follow its access in the editor too. */
export async function editableReportInput<T extends ReportInput>(
  ctx: OrgContext,
  input: T,
): Promise<T> {
  if (input.joined)
    return {
      ...input,
      joined: await Promise.all(input.joined.map((part) => editableJoinedPart(ctx, part))),
    };
  if (!input.categories?.length) return input;
  const categories = visibleCategories(input, await readableReportFields(ctx, input, false)).map(
    ({ category }) => category,
  );
  const visible = new Set(categories.map(categoryPath));
  const hidden = new Set(input.categories.map(categoryPath).filter((path) => !visible.has(path)));
  return {
    ...input,
    categories,
    columns: input.columns.filter((path) => !hidden.has(path)),
    grouping: input.grouping.filter(({ field }) => !hidden.has(field)),
    sort: input.sort && !hidden.has(input.sort.field) ? input.sort : null,
  };
}

/** Preserve definitions that were withheld from the editor, along with where they were used. */
export async function preserveHiddenCategories(
  ctx: OrgContext,
  input: ReportInput,
  id: string,
): Promise<ReportInput> {
  const before = (await storedInput(ctx, id))?.input;
  if (!before?.categories?.length || before.module !== input.module) return input;
  const relations = new Set((input.related ?? []).map(relationKey));
  const editable = await editableReportInput(ctx, before);
  const known = new Set((editable.categories ?? []).map(categoryPath));
  const missing = before.categories.filter((category) => {
    const { relation } = splitPath(category.source);
    return (relation === null || relations.has(relation)) && !known.has(categoryPath(category));
  });
  if (!missing.length) return input;
  const hidden = new Set(missing.map(categoryPath));
  const keep = <T>(original: readonly T[], next: readonly T[], pathOf: (item: T) => string) => {
    const together = [...next];
    for (const [index, item] of original.entries()) {
      if (hidden.has(pathOf(item))) together.splice(index, 0, item);
    }
    return together;
  };
  const rows = keep(
    before.grouping.filter(({ axis }) => !axis),
    input.grouping.filter(({ axis }) => !axis),
    ({ field }) => field,
  );
  return {
    ...input,
    categories: keep(before.categories, input.categories ?? [], categoryPath),
    columns: keep(before.columns, input.columns, (path) => path),
    grouping: [...rows, ...input.grouping.filter(({ axis }) => axis)],
    sort: input.sort ?? (before.sort && hidden.has(before.sort.field) ? before.sort : null),
  };
}

export async function readReportFields(
  ctx: OrgContext,
  id: string,
): Promise<FieldDefinition[] | null> {
  const input = (await storedInput(ctx, id))?.input;
  if (!input || input.joined) return null;
  const fields = await readableReportFields(ctx, input);
  return [
    ...fields,
    ...visibleCategories(input, fields).map(({ category, source }) =>
      categoryField(category, source),
    ),
    ...reportModules(input).map(recordCountField),
  ];
}

/** Whether the chart fits the report: known fields, a number to add up, a date to group by. */
export async function checkedChart(
  ctx: OrgContext,
  id: string,
  chart: ReportChart,
): Promise<ReportChart | null> {
  const input = (await storedInput(ctx, id))?.input;
  if (!input) return null;
  try {
    return await validateReportChart(definitionMetadata(), ctx, input, chart);
  } catch (error) {
    if (error && typeof error === "object" && "definitionCode" in error) return null;
    throw error;
  }
}

/** Stores or removes the chart. It may not name a field this person cannot see. */
export async function storeChart(
  ctx: OrgContext,
  id: string,
  chart: ReportChart | null,
): Promise<DefinitionResult<null>> {
  const stored = await storedInput(ctx, id);
  if (!stored) return { ok: false, error: { code: "not_found" } };
  if (stored.input.joined) return { ok: false, error: { code: "validation" } };
  if (chart && stored.readyMade && isFixed(stored.readyMade))
    return { ok: false, error: { code: "validation" } };
  if (chart) {
    const seen = new Set((await readReportFields(ctx, id))?.map((field) => field.apiName));
    const used = [
      chart.grouping?.field,
      ...(chart.measure?.function === "count" ? [] : [chart.measure?.field]),
    ];
    // A name that exists nowhere is refused as invalid by the port below.
    const valid = await checkedChart(ctx, id, chart);
    if (valid && !used.every((name) => seen.has(name)))
      return { ok: false, error: { code: "forbidden" } };
  }
  const { reports } = await definitionPorts();
  return reports.setChart(ctx, stored.readyMade ? { id, builtIn: stored.input } : { id }, chart);
}

/** Whether the conditions fit the report: known fields and values, at most five on one level. */
export async function isFilterFor(ctx: OrgContext, id: string, filter: Criteria): Promise<boolean> {
  const input = (await storedInput(ctx, id))?.input;
  // The missing report is reported by the run itself.
  if (!input) return true;
  if (input.joined) return false;
  try {
    const { criteria } = await validateReportDefinition(definitionMetadata(), ctx, {
      name: "filter",
      description: "",
      folder: "",
      module: input.module,
      // The filter is checked alone: a report with a deleted field can still be read.
      columns: ["id"],
      criteria: filter,
      grouping: [],
      aggregates: [],
      sort: null,
      ...(input.related ? { related: input.related } : {}),
    });
    return criteria !== null && isQuickFilter(criteria);
  } catch (error) {
    if (error && typeof error === "object" && "definitionCode" in error) return false;
    throw error;
  }
}
