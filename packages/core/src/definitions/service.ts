import { z } from "zod";
import { adminPermitted } from "../access-gate";
import type { AssignmentRule, ReadResult } from "../automation/types";
import type { Criteria, FieldDefinition } from "../records/contract";
import { validateCriteria } from "../records/fixture/query";
import type { OrgContext } from "../tenancy/types";
import {
  categoryField,
  categoryPath,
  isCategoryPath,
  MAX_REPORT_CATEGORY_COLUMNS,
  reportCategoryShape,
} from "./report-categories";
import {
  canReportAggregate,
  isReportDate,
  isReportGroupable,
  reportCategoryKind,
} from "./report-fields";
import {
  criteriaFields,
  isRelatedReportModule,
  linksTo,
  MAX_CHILD_RELATIONS,
  MAX_PARENT_RELATIONS,
  MAX_RELATION_DEPTH,
  MAX_REPORT_RELATIONS,
  recordCountModule,
  relatedField,
  relationDepth,
  relationFields,
  relationKey,
  reportModules,
} from "./report-relations";
import {
  type AssignmentDefinitionPort,
  type DefinitionCode,
  type DefinitionDependencies,
  type DefinitionResult,
  MAX_REPORT_COLUMN_GROUPS,
  MAX_REPORT_GROUPS,
  NUMERIC_REPORT_AGGREGATES,
  type OrganizationAddress,
  type OrganizationAddressPort,
  REPORT_AGGREGATES,
  REPORT_CHART_DATE_UNITS,
  REPORT_CHART_ORDERS,
  REPORT_CHART_TYPES,
  REPORT_DATE_UNITS,
  REPORT_GROUP_UNITS,
  type ReportChart,
  type ReportDefinition,
  type ReportDefinitionPort,
  type ReportInput,
  type ReportRelation,
  readyReportId,
  readyReportKey,
} from "./types";

const text = z.string().trim().min(1).max(255);
const shell = z.object({ module: text, name: text, description: z.string().max(4000) }).strict();
const direction = z.enum(["asc", "desc"]);
export const reportGroupShape = z
  .object({ field: text, direction, unit: z.enum(REPORT_DATE_UNITS).optional() })
  .strict();
/** The shape only; `validateCriteria` checks fields, comparators and values like the lists do. */
const criteriaShape: z.ZodType<Criteria> = z.lazy(() =>
  z.union([
    z
      .object({
        groupOperator: z.enum(["and", "or"]),
        group: z.array(criteriaShape).min(1).max(100),
      })
      .strict(),
    z.object({ field: text, comparator: text, value: z.json() }).strict(),
  ]),
) as never;
const relationShape = z
  .object({
    type: z.enum(["parent", "child", "subform"]),
    module: text.refine(isRelatedReportModule),
    link: text,
    from: text.optional(),
    include: z.enum(["all", "matching"]),
  })
  .strict();
const folderShape = z.string().trim().max(100);
const singleReport = shell
  .extend({
    columns: z.array(text).min(1).max(100),
    categories: z.array(reportCategoryShape).max(MAX_REPORT_CATEGORY_COLUMNS).optional(),
    criteria: criteriaShape.nullable(),
    quickViewId: text.optional(),
    grouping: z
      .array(
        reportGroupShape.extend({
          unit: z.enum(REPORT_GROUP_UNITS).optional(),
          by: z.literal("summary").optional(),
          axis: z.literal("column").optional(),
        }),
      )
      .refine((levels) => {
        const rows = levels.filter(({ axis }) => !axis).length;
        return (
          rows <= MAX_REPORT_GROUPS &&
          levels.length - rows <= MAX_REPORT_COLUMN_GROUPS &&
          levels.slice(0, rows).every(({ axis }) => !axis)
        );
      }),
    aggregates: z
      .array(z.object({ field: text, function: z.enum(REPORT_AGGREGATES) }).strict())
      .max(20)
      .refine((list) => new Set(list.map((a) => `${a.function} ${a.field}`)).size === list.length),
    sort: z.object({ field: text, direction }).strict().nullable(),
    folder: folderShape,
    related: z
      .array(relationShape)
      .max(MAX_REPORT_RELATIONS)
      .refine((list) => new Set(list.map(relationKey)).size === list.length)
      .optional(),
  })
  .strict();
const part = singleReport
  .omit({ description: true, folder: true, categories: true, grouping: true })
  .extend({ columns: z.array(text).max(100), sourceId: text.optional() })
  .strict();
const joinedReport = singleReport
  .omit({ categories: true, quickViewId: true, related: true })
  .extend({
    columns: z.tuple([]),
    criteria: z.null(),
    grouping: z.tuple([reportGroupShape]),
    aggregates: z.tuple([]),
    sort: z.null(),
    joined: z.array(part).min(2).max(3),
  })
  .strict();
const report = z.union([singleReport, joinedReport]);
export const reportMeasureShape = z.union([
  z.object({ function: z.literal("count") }).strict(),
  z.object({ function: z.enum(NUMERIC_REPORT_AGGREGATES), field: text }).strict(),
]);
const chartShape = z
  .object({
    type: z.enum(REPORT_CHART_TYPES),
    measure: z.union([
      reportMeasureShape,
      z.object({ function: z.literal("unique"), field: text }).strict(),
    ]),
    grouping: reportGroupShape.extend({ unit: z.enum(REPORT_CHART_DATE_UNITS).optional() }),
    order: z.enum(REPORT_CHART_ORDERS),
    limit: z.number().int().min(1).max(100).nullable(),
  })
  .strict();
export const organizationAddressEditSchema = z.strictObject({
  displayName: text,
  profileIds: z.array(z.uuid()).min(1).max(200).nullable().default(null),
});
const address = organizationAddressEditSchema.extend({
  address: z
    .email()
    .max(320)
    .transform((v) => v.toLowerCase()),
});
const key = z.string().min(1).max(200);
const reportKey = z.string().min(1).max(100);
const uuid = z.uuid();
const fail = <T>(code: DefinitionCode): DefinitionResult<T> => ({ ok: false, error: { code } });
export function reject(code: DefinitionCode): never {
  throw { definitionCode: code };
}
export async function safe<T>(work: () => Promise<T>): Promise<DefinitionResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    const code =
      error && typeof error === "object" && "definitionCode" in error
        ? error.definitionCode
        : "unavailable";
    return fail(
      (["validation", "forbidden", "not_found", "conflict"] as unknown[]).includes(code)
        ? (code as DefinitionCode)
        : "unavailable",
    );
  }
}
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  return result.success ? result.data : reject("validation");
}
const depthOf = (criteria: Criteria): number =>
  "group" in criteria ? 1 + Math.max(...criteria.group.map(depthOf)) : 1;

/** Shared draft validation; preview never persists a report or bypasses record reads. */
export async function validateReportDefinition(
  customization: DefinitionDependencies["customization"],
  ctx: OrgContext,
  raw: unknown,
): Promise<ReportInput> {
  const parsed = parse(report, raw) as ReportInput;
  if (parsed.joined) {
    const [shared] = parsed.grouping;
    const sourceIds = parsed.joined.flatMap(({ sourceId }) => (sourceId ? [sourceId] : []));
    if (!shared || isCategoryPath(shared.field) || new Set(sourceIds).size !== sourceIds.length)
      reject("validation");
    const { joined, ...input } = parsed;
    await validateReportDefinition(customization, ctx, { ...input, columns: [shared.field] });
    await Promise.all(
      joined.map(({ sourceId: _, ...part }) => {
        if (part.module !== input.module) reject("validation");
        return validateReportDefinition(customization, ctx, {
          ...part,
          columns: part.columns.length ? part.columns : [shared.field],
          description: "",
          folder: "",
          grouping: [],
        });
      }),
    );
    return parsed;
  }
  const { related = [], categories = [], ...input } = parsed;
  const closed = await customization.closedModules?.(ctx);
  const read = async (module: string) => {
    if (closed?.has(module)) reject("validation");
    try {
      const { fields } = await customization.readEffective(ctx.orgId, module);
      return new Map(fields.filter((f) => f.lifecycle === "active").map((f) => [f.apiName, f]));
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "not_found")
        reject("validation");
      throw error;
    }
  };
  const own = await read(input.module);
  const fields = new Map<string, FieldDefinition>(own);
  const earlier = new Map<string, ReportRelation>();
  const moduleFields = new Map([[input.module, own]]);
  const perSource = new Map<string | undefined, { parent: number; child: number }>();
  for (const relation of related) {
    const key = relationKey(relation);
    const source = relation.from ? earlier.get(relation.from) : undefined;
    if (relationDepth(key) > MAX_RELATION_DEPTH || (relation.from && source?.type !== "child"))
      reject("validation");
    const sourceModule = source?.module ?? input.module;
    const counts = perSource.get(relation.from) ?? { parent: 0, child: 0 };
    const side = relation.type === "parent" ? "parent" : "child";
    counts[side] += 1;
    if (counts.parent > MAX_PARENT_RELATIONS || counts.child > MAX_CHILD_RELATIONS)
      reject("validation");
    perSource.set(relation.from, counts);
    const known = moduleFields.get(relation.module) ?? (await read(relation.module));
    moduleFields.set(relation.module, known);
    if (relation.type === "subform") {
      const rows = own.get(relation.link);
      if (source || relation.module !== input.module || !rows?.subform) reject("validation");
    } else {
      const [from, to] =
        relation.type === "parent"
          ? [moduleFields.get(sourceModule), relation.module]
          : [known, sourceModule];
      if (!linksTo(from?.get(relation.link), to)) reject("validation");
    }
    earlier.set(key, relation);
    for (const field of relationFields(relation, [...known.values()])) {
      const joined = relatedField(key, field);
      fields.set(joined.apiName, joined);
    }
  }
  for (const category of categories) {
    const source = fields.get(category.source);
    const path = categoryPath(category);
    if (!source || reportCategoryKind(source) !== category.kind || fields.has(path))
      reject("validation");
    fields.set(path, categoryField(category, source));
  }
  if (
    new Set(input.columns).size !== input.columns.length ||
    input.columns.some((c) => !fields.has(c))
  )
    reject("validation");
  if (input.criteria !== null) {
    if (criteriaFields(input.criteria).some(isCategoryPath) || depthOf(input.criteria) > 10)
      reject("validation");
    try {
      validateCriteria(input.criteria, fields);
    } catch {
      reject("validation");
    }
  }
  for (const group of input.grouping) {
    const field = fields.get(group.field);
    if (
      !field ||
      (isCategoryPath(group.field) && (group.axis || group.by)) ||
      !isReportGroupable(field) ||
      isReportDate(field) !== (group.unit !== undefined)
    )
      reject("validation");
  }
  if (new Set(input.grouping.map((group) => group.field)).size !== input.grouping.length)
    reject("validation");
  const modules = new Set(reportModules({ module: input.module, related }));
  for (const aggregate of input.aggregates) {
    const module = recordCountModule(aggregate.field);
    if (module) {
      if (aggregate.function !== "unique" || !modules.has(module)) reject("validation");
      continue;
    }
    const field = fields.get(aggregate.field);
    if (!field || !canReportAggregate(field, aggregate.function)) reject("validation");
  }
  if (input.sort && !fields.has(input.sort.field)) reject("validation");
  return {
    ...input,
    ...(related.length ? { related } : {}),
    ...(categories.length ? { categories } : {}),
  } as ReportInput;
}

/** The chart follows the same rules as a grouping and a summary of its report. */
export async function validateReportChart(
  customization: DefinitionDependencies["customization"],
  ctx: OrgContext,
  source: Pick<ReportInput, "module" | "related" | "categories" | "joined">,
  raw: unknown,
): Promise<ReportChart> {
  if (source.joined) reject("validation");
  const chart = parse(chartShape, raw) as ReportChart;
  await validateReportDefinition(customization, ctx, {
    name: "chart",
    description: "",
    folder: "",
    module: source.module,
    columns: [chart.grouping.field],
    criteria: null,
    grouping: [chart.grouping],
    aggregates: chart.measure.function === "count" ? [] : [chart.measure],
    sort: null,
    ...(source.related ? { related: source.related } : {}),
    ...(source.categories ? { categories: source.categories } : {}),
  });
  return chart;
}

export function createDefinitionPorts(deps: DefinitionDependencies): {
  reports: ReportDefinitionPort;
  automation: AssignmentDefinitionPort;
  organizationAddresses: OrganizationAddressPort;
} {
  const { repository: repo } = deps;
  const admin = async (ctx: OrgContext) => {
    if (!(await adminPermitted(ctx, "manageAutomation", deps.access))) reject("forbidden");
  };
  const writer = async (ctx: OrgContext) => {
    if (ctx.role !== "admin" && !(await deps.canManageReports(ctx))) reject("forbidden");
  };
  /** Everybody with the manage permission writes their own reports; administrators write all. */
  const own = async (ctx: OrgContext, row: unknown) => {
    if (!row || (row as ReportDefinition).readyId) reject("not_found");
    if (ctx.role !== "admin" && (row as ReportDefinition).createdBy !== ctx.userId)
      reject("forbidden");
  };
  const validateModule = async (ctx: OrgContext, module: string) => {
    try {
      return await deps.customization.readEffective(ctx.orgId, module);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "not_found")
        reject("validation");
      throw error;
    }
  };
  const validateReport = (ctx: OrgContext, raw: unknown) =>
    validateReportDefinition(deps.customization, ctx, raw);
  /** A chart of a module the report no longer reads has nothing left to draw. */
  const dropUnfitChart = async (ctx: OrgContext, id: string, report: ReportInput) => {
    const chart = await repo.reportChart(ctx, id);
    if (!chart) return;
    const fits = await safe(() => validateReportChart(deps.customization, ctx, report, chart));
    if (!fits.ok && fits.error.code === "validation") await repo.setReportChart(ctx, id, null);
  };
  const reports: ReportDefinitionPort = {
    list: (ctx) =>
      safe(async () => {
        const rows = (await repo.list(ctx, "report_definitions")) as ReportDefinition[];
        return rows.filter(({ readyId }) => !readyId);
      }),
    get: (ctx, id) =>
      safe(async () => {
        if (!uuid.safeParse(id).success) reject("not_found");
        const row = (await repo.get(ctx, "report_definitions", id)) as ReportDefinition | null;
        return row && !row.readyId ? row : reject("not_found");
      }),
    create: (ctx, input, options) =>
      safe(async () => {
        await writer(ctx);
        const k = parse(key, options?.idempotencyKey);
        // Only `changeReady` stores a ready-made report.
        if (readyReportId(k).readyId !== undefined) reject("validation");
        const previous = await repo.getByIdempotencyKey(ctx, "report_definitions", k);
        if (previous) return previous as ReportDefinition;
        const data = await validateReport(ctx, input);
        return (await repo.create(ctx, "report_definitions", data, k)) as ReportDefinition;
      }),
    update: (ctx, input, options) =>
      safe(async () => {
        await writer(ctx);
        const { id, ...raw } = input;
        if (!uuid.safeParse(id).success) reject("not_found");
        const revision = parse(z.number().int().positive(), options?.expectedRevision);
        await own(ctx, await repo.get(ctx, "report_definitions", id));
        const updated = await repo.updateReport(
          ctx,
          { ...(await validateReport(ctx, raw)), id },
          revision,
        );
        await dropUnfitChart(ctx, id, updated);
        return updated;
      }),
    listDeleted: (ctx) =>
      safe(async () => {
        const rows = (await repo.listDeletedReports(ctx)).filter(({ readyId }) => !readyId);
        return ctx.role === "admin" ? rows : rows.filter((row) => row.createdBy === ctx.userId);
      }),
    remove: (ctx, id) =>
      safe(async () => {
        await writer(ctx);
        if (!uuid.safeParse(id).success) reject("not_found");
        await own(ctx, await repo.get(ctx, "report_definitions", id));
        await repo.setReportDeleted(ctx, id, true);
        return null;
      }),
    restore: (ctx, id) =>
      safe(async () => {
        await writer(ctx);
        const deleted = (await repo.listDeletedReports(ctx)).find((row) => row.id === id);
        await own(ctx, deleted ?? null);
        return repo.setReportDeleted(ctx, id, false);
      }),
    move: (ctx, id, folder) =>
      safe(async () => {
        await writer(ctx);
        if (!uuid.safeParse(id).success) reject("not_found");
        const row = (await repo.get(ctx, "report_definitions", id)) as ReportDefinition;
        await own(ctx, row);
        // Not checked again: a field deleted since then must not hold the report in its folder.
        await repo.updateReport(ctx, { ...row, folder: parse(folderShape, folder) }, row.revision);
        return null;
      }),
    changedReady: (ctx) =>
      safe(async () => {
        const [present, deleted] = await Promise.all([
          repo.list(ctx, "report_definitions") as Promise<ReportDefinition[]>,
          repo.listDeletedReports(ctx),
        ]);
        const changed = (rows: readonly ReportDefinition[], removed: boolean) =>
          rows.flatMap((row) =>
            row.readyId ? [{ definition: { ...row, readyId: row.readyId }, deleted: removed }] : [],
          );
        return [...changed(present, false), ...changed(deleted, true)];
      }),
    changeReady: (ctx, { id, builtIn }, change) =>
      safe(async () => {
        await writer(ctx);
        if (ctx.role !== "admin") reject("forbidden");
        const k = readyReportKey(parse(reportKey, id));
        const known = (await repo.getByIdempotencyKey(
          ctx,
          "report_definitions",
          k,
        )) as ReportDefinition | null;
        const deleted =
          known !== null && (await repo.get(ctx, "report_definitions", known.id)) === null;
        const store = async (input: ReportInput) =>
          known ?? ((await repo.create(ctx, "report_definitions", input, k)) as ReportDefinition);
        if ("deleted" in change) {
          if (change.deleted === deleted) reject("not_found");
          return repo.setReportDeleted(ctx, (await store(builtIn)).id, change.deleted);
        }
        if (deleted) reject("not_found");
        if ("folder" in change) {
          const folder = parse(folderShape, change.folder);
          if (!known) return store({ ...builtIn, folder });
          return repo.updateReport(ctx, { ...known, folder }, known.revision);
        }
        const input = await validateReport(ctx, change.input);
        if (input.joined) reject("validation");
        if (change.expectedRevision !== (known?.revision ?? 0)) reject("conflict");
        const saved = known
          ? await repo.updateReport(ctx, { ...input, id: known.id }, known.revision)
          : await store(input);
        await dropUnfitChart(ctx, id, saved);
        return saved;
      }),
    states: (ctx) => safe(() => repo.reportStates(ctx)),
    setFavorite: (ctx, reportId, favorite) =>
      safe(async () => {
        await repo.setReportState(ctx, parse(reportKey, reportId), {
          favorite: parse(z.boolean(), favorite),
        });
        return null;
      }),
    markViewed: (ctx, reportId) =>
      safe(async () => {
        await repo.setReportState(ctx, parse(reportKey, reportId), { viewed: true });
        return null;
      }),
    chart: (ctx, reportId) => safe(() => repo.reportChart(ctx, parse(reportKey, reportId))),
    setChart: (ctx, { id, builtIn }, chart) =>
      safe(async () => {
        await writer(ctx);
        let source = builtIn;
        if (builtIn) {
          if (ctx.role !== "admin") reject("forbidden");
        } else {
          if (!uuid.safeParse(id).success) reject("not_found");
          const row = (await repo.get(ctx, "report_definitions", id)) as ReportDefinition | null;
          await own(ctx, row);
          source = row ?? undefined;
        }
        await repo.setReportChart(
          ctx,
          parse(reportKey, id),
          chart === null || !source
            ? null
            : await validateReportChart(deps.customization, ctx, source, chart),
        );
        return null;
      }),
  };
  const organizationAddresses: OrganizationAddressPort = {
    list: (ctx) =>
      safe(async () => {
        await admin(ctx);
        return (await repo.list(ctx, "organization_email_addresses")) as OrganizationAddress[];
      }),
    add: (ctx, input, options) =>
      safe(async () => {
        await admin(ctx);
        const k = parse(key, options?.idempotencyKey);
        const previous = await repo.getByIdempotencyKey(ctx, "organization_email_addresses", k);
        if (previous) return previous as OrganizationAddress;
        return (await repo.create(
          ctx,
          "organization_email_addresses",
          parse(address, input),
          k,
        )) as OrganizationAddress;
      }),
  };
  const automation: AssignmentDefinitionPort = {
    createAssignmentShell: (ctx, input, options) =>
      safe(async () => {
        await admin(ctx);
        const k = parse(key, options?.idempotencyKey);
        const previous = await repo.getByIdempotencyKey(ctx, "assignment_shells", k);
        if (previous) return previous as AssignmentRule;
        const data = parse(shell, input);
        await validateModule(ctx, data.module);
        return (await repo.create(ctx, "assignment_shells", data, k)) as AssignmentRule;
      }),
    async list(ctx, query) {
      if (!(await adminPermitted(ctx, "manageAutomation", deps.access)))
        return { ok: false, error: { code: "forbidden" } };
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100)
        return { ok: false, error: { code: "invalid_query" } };
      let after = "";
      if (query.cursor !== undefined) {
        try {
          const cursor = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
          if (
            cursor.org !== ctx.orgId ||
            cursor.user !== ctx.userId ||
            cursor.module !== (query.module ?? null) ||
            cursor.kind !== query.kind ||
            typeof cursor.after !== "string" ||
            !uuid.safeParse(cursor.after).success
          )
            throw new Error();
          after = cursor.after;
        } catch {
          return { ok: false, error: { code: "invalid_query" } };
        }
      }
      const result = await safe(async () => {
        const rows =
          query.kind === "assignment"
            ? ((await repo.list(ctx, "assignment_shells")) as AssignmentRule[])
            : [];
        const matching = rows
          .filter((r) => (!query.module || r.module === query.module) && r.id > after)
          .sort((a, b) => a.id.localeCompare(b.id));
        const items = matching.slice(0, query.limit);
        const nextCursor =
          matching.length > query.limit
            ? Buffer.from(
                JSON.stringify({
                  org: ctx.orgId,
                  user: ctx.userId,
                  module: query.module ?? null,
                  kind: query.kind,
                  after: items.at(-1)?.id,
                }),
              ).toString("base64url")
            : null;
        return { items, nextCursor };
      });
      return result.ok ? result : { ok: false, error: { code: "unavailable" } };
    },
    async get(ctx, query): Promise<ReadResult<AssignmentRule>> {
      if (!(await adminPermitted(ctx, "manageAutomation", deps.access)))
        return { ok: false, error: { code: "forbidden" } };
      if (query.kind !== "assignment" || !uuid.safeParse(query.id).success)
        return { ok: false, error: { code: "not_found" } };
      const result = await safe(
        async () =>
          ((await repo.get(ctx, "assignment_shells", query.id)) as AssignmentRule) ??
          reject("not_found"),
      );
      return result.ok
        ? result
        : {
            ok: false,
            error: { code: result.error.code === "not_found" ? "not_found" : "unavailable" },
          };
    },
  };
  return { reports, automation, organizationAddresses };
}
