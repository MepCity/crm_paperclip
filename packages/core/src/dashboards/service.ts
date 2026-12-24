import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { isReportDate, isReportNumber } from "../definitions/report-fields";
import { isRelatedReportModule, linksTo } from "../definitions/report-relations";
import {
  parse,
  reject,
  reportGroupShape,
  reportMeasureShape,
  safe,
  validateReportDefinition,
} from "../definitions/service";
import {
  COMPARED_DATE_UNITS,
  REPORT_CHART_ORDERS,
  REPORT_DATE_UNITS,
  type ReportGroup,
} from "../definitions/types";
import { isAppError } from "../errors";
import { isRecordDay } from "../format";
import { type Criteria, criteriaRows } from "../records";
import type { OrgContext } from "../tenancy/types";
import {
  COHORT_PERIODS,
  DASHBOARD_ACCESS,
  DASHBOARD_COMPONENT_TYPES,
  DASHBOARD_PERIODS,
  DASHBOARD_STYLES,
  DASHBOARD_TRASH_DAYS,
  type Dashboard,
  type DashboardComponent,
  type DashboardComponentType,
  type DashboardInput,
  type DashboardMeasure,
  type DashboardPort,
  type DashboardQuery,
  type DashboardRepository,
  type DashboardStyle,
  type DashboardWideFilter,
  isFilterField,
  isReadyKey,
  isSingleValue,
  isWideFilterField,
  MAX_COMPONENT_CRITERIA,
  MAX_CONVERSION_STAGES,
  MAX_DASHBOARD_COMPONENTS,
  MAX_FILTER_FIELDS,
  MAX_WIDE_FILTER_FIELDS,
  readyKey,
  SHARED_FILTER_FIELDS,
  SHORT_UNITS,
  stylesOf,
} from "./types";

interface ReadyMadeDashboard {
  id: string;
  input: DashboardInput;
}
export interface DashboardDependencies {
  repository: DashboardRepository;
  customization: Parameters<typeof validateReportDefinition>[0];
  /** Resolved by server authorization, never from client payloads. */
  canManage(ctx: OrgContext): Promise<boolean>;
  /** The role of the acting person in this organization. */
  roleOf(ctx: OrgContext): Promise<string | null>;
  /** The dashboards every organization starts with; whoever manages dashboards may change them. */
  readyMade?: readonly ReadyMadeDashboard[];
}

const MAX_COMPARED = 20;
const ALL_STYLES = [...new Set(Object.values(DASHBOARD_STYLES).flat())] as [
  DashboardStyle,
  ...DashboardStyle[],
];
const hasRows = (type: DashboardComponentType) => type === "monitor" || type === "comparator";
const hasGroups = (type: DashboardComponentType) => !isSingleValue(type) && type !== "stage";

const text = z.string().trim().min(1).max(255);
const day = z.string().refine(isRecordDay);
const period = z.union([
  z.enum(DASHBOARD_PERIODS),
  z
    .object({ from: day, to: day })
    .strict()
    .refine((range) => range.from <= range.to),
]);
const query = z
  .object({
    module: text,
    // Checked by the report rules below.
    criteria: z.json().nullable(),
    measure: reportMeasureShape,
    dateField: text,
  })
  .strict();
const metric = z.object({ measure: reportMeasureShape, criteria: z.json().nullable() }).strict();
const names = (most: number) =>
  z
    .array(text)
    .min(2)
    .max(most)
    .refine((list) => new Set(list).size === list.length);
const comparison = z.union([
  z.object({ by: z.enum(["users", "roles"]), values: names(MAX_COMPARED) }).strict(),
  z.object({ by: z.literal("picklist"), field: text, values: names(MAX_COMPARED) }).strict(),
  z
    .object({
      by: z.literal("time"),
      unit: z.enum(COMPARED_DATE_UNITS),
      values: names(MAX_COMPARED).refine((list) => list.every(isRecordDay)),
    })
    .strict(),
  z
    .object({
      by: z.literal("custom"),
      values: z
        .array(
          z
            .object({ from: day, to: day })
            .strict()
            .refine((range) => range.from <= range.to),
        )
        .min(2)
        .max(MAX_COMPARED),
    })
    .strict(),
]);
const days = z.number().int().min(1).max(3650);
const stages = z
  .object({
    field: text,
    won: z.array(text).max(50),
    lost: z.array(text).max(50),
    days,
    eachDays: z.record(text, days).optional(),
  })
  .strict()
  .refine(({ won, lost }) => won.length + lost.length > 0 && !won.some((v) => lost.includes(v)));
const conversion = z
  .object({
    first: text,
    stages: z
      .array(
        z
          .object({
            name: text,
            path: z
              .array(
                z.object({ module: text, field: text, direction: z.enum(["to", "from"]) }).strict(),
              )
              .min(1)
              .max(3),
            criteria: z.json().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_CONVERSION_STAGES - 1),
  })
  .strict();
const related = z
  .array(
    z
      .object({
        type: z.enum(["parent", "child"]),
        module: text,
        link: text,
        include: z.enum(["all", "matching"]),
      })
      .strict(),
  )
  .min(1)
  .max(5);
const ascending = (list: readonly number[]) =>
  list.every((value, index) => index === 0 || value > (list[index - 1] as number));
const borders = z.array(z.number()).min(1).max(3).refine(ascending);
const category = z.union([
  z.object({ name: text, values: z.array(text).min(1).max(200) }).strict(),
  z
    .object({ name: text, from: z.number().nullable(), to: z.number().nullable() })
    .strict()
    .refine(
      ({ from, to }) =>
        (from !== null || to !== null) && (from === null || to === null || from < to),
    ),
]);
const categories = z
  .array(category)
  .min(1)
  .max(20)
  .refine((list) => new Set(list.map(({ name }) => name)).size === list.length)
  .refine((list) => {
    const values = list.flatMap((item) => ("values" in item ? item.values : []));
    return new Set(values).size === values.length;
  });
const component = query
  .extend({
    id: z.string().regex(/^[\w-]{1,60}$/),
    type: z.enum(DASHBOARD_COMPONENT_TYPES),
    title: text,
    reportId: z.uuid().nullable(),
    grouping: reportGroupShape.nullable(),
    order: z.enum(REPORT_CHART_ORDERS),
    limit: z.number().int().min(1).max(100).nullable(),
    period: period.nullable(),
    compare: z.boolean(),
    target: z.number().positive().nullable(),
    rows: z.array(query.extend({ title: text }).strict()).max(20),
    style: z.enum(ALL_STYLES).optional(),
    breakdown: reportGroupShape.optional(),
    elapsed: z
      .object({
        from: text,
        to: text,
        unit: z.enum(REPORT_DATE_UNITS),
        first: z.number().int().min(1).max(COHORT_PERIODS),
        last: z.number().int().min(1).max(COHORT_PERIODS),
      })
      .strict()
      .refine((value) => value.first <= value.last && value.from !== value.to)
      .optional(),
    against: metric.optional(),
    metrics: z.array(metric).min(1).max(5).optional(),
    second: reportMeasureShape.optional(),
    size: reportMeasureShape.optional(),
    borders: z.object({ x: borders, y: borders }).strict().optional(),
    lessIsBetter: z
      .array(z.enum(["x", "y"]))
      .max(2)
      .optional(),
    categories: categories.optional(),
    ratio: query.optional(),
    split: reportGroupShape.optional(),
    comparison: comparison.optional(),
    stages: stages.optional(),
    conversion: conversion.optional(),
    related: related.optional(),
    pending: z.literal(true).optional(),
    short: z
      .object({
        unit: z.enum(SHORT_UNITS),
        decimals: z.number().int().min(0).max(3),
        measures: z.array(z.number().int().min(0).max(20)).min(1).max(20),
      })
      .strict()
      .optional(),
    filter: z
      .object({
        fields: z
          .array(text)
          .min(1)
          .max(MAX_FILTER_FIELDS)
          .refine((list) => new Set(list).size === list.length),
        criteria: z.json().nullable(),
      })
      .strict()
      .optional(),
    width: z.number().int().min(2).max(12),
    height: z.number().int().min(1).max(6),
  })
  .strict()
  .refine((value) =>
    hasRows(value.type)
      ? value.rows.length > 0 && value.grouping === null && value.reportId === null
      : value.rows.length === 0 &&
        // A conversion may count all its records as one line.
        (value.type === "conversion" || hasGroups(value.type) === (value.grouping !== null)),
  )
  .refine((value) => {
    const { type } = value;
    const only = (field: unknown, ...types: DashboardComponentType[]) =>
      field === undefined || types.includes(type);
    const plane = type === "quadrant" || type === "zone";
    const parts = type === "zone" ? 3 : 1;
    return (
      (type === "cohort"
        ? (value.breakdown === undefined) !== (value.elapsed === undefined)
        : value.elapsed === undefined) &&
      (type !== "heatmap" || value.breakdown !== undefined) &&
      only(value.breakdown, "cohort", "heatmap", "column", "bar") &&
      (type === "conversion") === (value.conversion !== undefined) &&
      // The lookups between the stages lead from the records themselves.
      (type !== "conversion" ||
        (value.measure.function === "count" && !value.related && !value.reportId)) &&
      (value.related === undefined || (value.reportId === null && !value.rows.length)) &&
      plane === (value.second !== undefined) &&
      (type === "comparator") === (value.comparison !== undefined) &&
      (type === "stage") === (value.stages !== undefined) &&
      only(value.against, "cohort") &&
      only(value.metrics, "cohort") &&
      only(value.size, "quadrant", "zone") &&
      only(value.categories, "cohort", "quadrant", "zone", "conversion") &&
      only(value.lessIsBetter, "zone", "anomaly") &&
      only(value.ratio, "anomaly") &&
      only(value.split, "anomaly") &&
      (value.style === undefined || stylesOf(type).includes(value.style)) &&
      (value.borders === undefined ||
        (plane && value.borders.x.length === parts && value.borders.y.length === parts)) &&
      // The columns of an older cohort are groups, not a duration: nothing to set against them.
      (type !== "cohort" ||
        value.elapsed !== undefined ||
        (!value.against && !value.metrics && !value.categories)) &&
      // Averages have no meaningful ratio, and a ratio has no groups.
      (value.ratio === undefined ||
        (value.split === undefined &&
          value.measure.function !== "average" &&
          value.ratio.measure.function !== "average")) &&
      // The periods before the shown ones are found by the same date.
      (type !== "anomaly" ||
        (value.grouping?.unit !== undefined && value.grouping.field === value.dateField))
    );
  });
const components = z
  .array(component)
  .max(MAX_DASHBOARD_COMPONENTS)
  .refine((list) => new Set(list.map(({ id }) => id)).size === list.length);
const subjects = z.array(z.string().min(1).max(100)).max(500);
const wideFilter = z
  .object({
    module: text.nullable(),
    fields: z
      .array(text)
      .min(1)
      .max(MAX_WIDE_FILTER_FIELDS)
      .refine((list) => new Set(list).size === list.length),
  })
  .strict()
  .refine(
    ({ module, fields }) =>
      module !== null ||
      fields.every((name) => (SHARED_FILTER_FIELDS as readonly string[]).includes(name)),
  );
const dashboard = z
  .object({
    name: text,
    description: z.string().max(4000),
    folder: z.string().trim().max(100),
    access: z.enum(DASHBOARD_ACCESS),
    sharedUsers: subjects,
    sharedRoles: subjects,
    period: period.nullable(),
    components,
    filter: wideFilter.optional(),
  })
  .strict();
const key = z.string().min(1).max(200);
const stateKey = z.string().min(1).max(100);
const isId = (id: string) => z.uuid().safeParse(id).success;

/** A report refuses the same summary twice; two axes may well show the same number. */
const distinct = (measures: readonly (DashboardMeasure | undefined)[]) => [
  ...new Map(
    measures.flatMap((measure) =>
      !measure || measure.function === "count"
        ? []
        : [[`${measure.function} ${measure.field}`, measure] as const],
    ),
  ).values(),
];
/** Every set of conditions somebody wrote into a component. */
const conditionsOf = (item: DashboardComponent): (Criteria | null)[] => [
  item.criteria,
  ...item.rows.map((row) => row.criteria),
  item.ratio?.criteria ?? null,
  item.against?.criteria ?? null,
  ...(item.metrics ?? []).map((part) => part.criteria),
  ...(item.conversion?.stages ?? []).map((part) => part.criteria),
];
/** Rules that came later than some stored components; those stay as they are. */
const breaksLimits = (item: DashboardComponent) =>
  conditionsOf(item).some((criteria) => criteriaRows(criteria).length > MAX_COMPONENT_CRITERIA) ||
  (item.type === "anomaly" && item.period === "this_year" && item.grouping?.unit === "day");

/** Administrators open every dashboard, as they do with reports. */
export const canReadDashboard = (
  ctx: Pick<OrgContext, "userId" | "role">,
  roleId: string | null,
  row: Dashboard,
) =>
  ctx.role === "admin" ||
  row.createdBy === ctx.userId ||
  row.access === "everyone" ||
  (row.access === "selected" &&
    (row.sharedUsers.includes(ctx.userId) ||
      (roleId !== null && row.sharedRoles.includes(roleId))));

export function createDashboardPort(deps: DashboardDependencies): DashboardPort {
  const { repository: repo } = deps;
  const writer = async (ctx: OrgContext) => {
    if (ctx.role !== "admin" && !(await deps.canManage(ctx))) reject("forbidden");
  };
  const { readyMade = [] } = deps;
  const readyOf = (id: string) => readyMade.find((item) => item.id === id);
  /** A ready-made dashboard as this organization has it; null once it is deleted. */
  const ready = async (ctx: OrgContext, { id, input }: ReadyMadeDashboard) => {
    const known = await repo.getByIdempotencyKey(ctx, readyKey(id));
    const nobody = { id, createdBy: "" };
    if (!known) {
      const untouched = { revision: 0, updatedBy: "", createdAt: "", updatedAt: "" };
      return { storedId: null, row: { ...input, ...nobody, ...untouched } };
    }
    const row = await repo.get(ctx, known.id);
    return row && { storedId: row.id, row: { ...row, ...nobody } };
  };
  /** Its row, made now if nobody has changed it before. */
  const storedReady = async (ctx: OrgContext, item: ReadyMadeDashboard) => {
    const found = (await ready(ctx, item)) ?? reject("not_found");
    if (found.storedId !== null) return { ...found.row, id: found.storedId };
    return { ...(await repo.create(ctx, item.input, readyKey(item.id))), revision: 0 };
  };
  const readable = async (ctx: OrgContext, id: string): Promise<Dashboard> => {
    const first = readyOf(id);
    if (first) return (await ready(ctx, first))?.row ?? reject("not_found");
    const row = isId(id) ? await repo.get(ctx, id) : null;
    // Somebody else's private dashboard does not exist for this person.
    return row && canReadDashboard(ctx, await deps.roleOf(ctx), row) ? row : reject("not_found");
  };
  const own = async (ctx: OrgContext, id: string): Promise<Dashboard> => {
    const row = await readable(ctx, id);
    return ctx.role === "admin" || row.createdBy === ctx.userId ? row : reject("forbidden");
  };
  /** The rules of reports: known active fields, fitting comparators and number measures. */
  async function checkQuery<T extends DashboardQuery & Pick<DashboardComponent, "related">>(
    ctx: OrgContext,
    value: T,
    grouping: readonly ReportGroup[] = [],
    others: readonly (DashboardMeasure | undefined)[] = [],
  ): Promise<T> {
    const between = {
      field: value.dateField,
      comparator: "between" as const,
      value: ["2000-01-01", "2000-01-02"],
    };
    const checked = await validateReportDefinition(deps.customization, ctx, {
      name: "component",
      description: "",
      folder: "",
      module: value.module,
      columns: [value.dateField],
      // Only a date field can be compared like this.
      criteria: {
        groupOperator: "and",
        group: value.criteria === null ? [between] : [between, value.criteria],
      },
      grouping,
      aggregates: distinct([value.measure, ...others]),
      sort: null,
      ...(value.related ? { related: value.related } : {}),
    });
    const criteria =
      checked.criteria && "group" in checked.criteria ? checked.criteria.group[1] : undefined;
    return { ...value, module: checked.module, criteria: criteria ?? null };
  }
  /** The picklist and the values a component names must exist when it is saved. */
  async function checkPicklist(ctx: OrgContext, module: string, name: string, values: string[]) {
    const { fields } = await deps.customization.readEffective(ctx.orgId, module);
    const field = fields.find((item) => item.apiName === name && item.lifecycle === "active");
    const known = new Set(field?.picklist?.map((option) => option.storedValue));
    if (field?.dataType !== "picklist" || values.some((value) => !known.has(value)))
      reject("validation");
    return known;
  }
  /** Every lookup of a conversion leads where its next module is; the conditions fit the last. */
  async function checkConversion(
    ctx: OrgContext,
    { module: base, conversion: value }: DashboardComponent,
  ) {
    if (!value) return {};
    const lookups = async (module: string, name: string, target: string) => {
      const { fields } = await deps.customization.readEffective(ctx.orgId, module);
      const field = fields.find((item) => item.apiName === name && item.lifecycle === "active");
      return linksTo(field, target);
    };
    const stages = await Promise.all(
      value.stages.map(async (stage) => {
        let before = base;
        for (const { module, field, direction } of stage.path) {
          const [from, to] = direction === "to" ? [before, module] : [module, before];
          if (!isRelatedReportModule(module) || !(await lookups(from, field, to)))
            reject("validation");
          before = module;
        }
        const { criteria } = await checkQuery(ctx, {
          module: before,
          criteria: stage.criteria,
          measure: { function: "count" as const },
          dateField: "Created_Time",
        });
        return { ...stage, criteria };
      }),
    );
    return { conversion: { ...value, stages } };
  }
  async function checkParts(ctx: OrgContext, item: DashboardComponent) {
    const { module, dateField, elapsed, categories, comparison, stages, filter } = item;
    const read = async () => {
      const { fields } = await deps.customization.readEffective(ctx.orgId, module);
      return (name: string | undefined) =>
        fields.find((field) => field.apiName === name && field.lifecycle === "active");
    };
    const part = async <T extends { measure: DashboardMeasure; criteria: Criteria | null }>(
      metric: T,
    ): Promise<T> => {
      const { criteria } = await checkQuery(ctx, { ...metric, module, dateField });
      return { ...metric, criteria };
    };
    if (elapsed) {
      const find = await read();
      const dates = [find(elapsed.from), find(elapsed.to)];
      if (!dates.every((field) => field && isReportDate(field))) reject("validation");
    }
    if (categories) {
      const field = (await read())(item.grouping?.field);
      const picklist = categories.every((entry) => "values" in entry);
      const range = categories.every((entry) => !("values" in entry));
      if (!field || !(picklist ? field.dataType === "picklist" : range && isReportNumber(field)))
        reject("validation");
    }
    if (comparison?.by === "picklist") {
      if (item.rows.some((row) => row.module !== module)) reject("validation");
      await checkPicklist(ctx, module, comparison.field, [...comparison.values]);
    }
    if (stages) {
      const known = await checkPicklist(ctx, module, stages.field, [...stages.won, ...stages.lost]);
      if (known.size < 2 || known.size > 50) reject("validation");
    }
    if (filter) {
      const find = await read();
      if (
        !filter.fields.every((name) => isFilterField(find(name))) ||
        criteriaRows(filter.criteria).some((row) => !filter.fields.includes(row.field)) ||
        [...item.rows, item.ratio].some((query) => query && query.module !== module)
      )
        reject("validation");
    }
    return {
      ...(await checkConversion(ctx, item)),
      ...(item.against ? { against: await part(item.against) } : {}),
      ...(item.metrics ? { metrics: await Promise.all(item.metrics.map(part)) } : {}),
      ...(item.ratio ? { ratio: await checkQuery(ctx, item.ratio) } : {}),
      ...(filter
        ? { filter: { ...filter, criteria: (await part({ ...item, ...filter })).criteria } }
        : {}),
    };
  }
  async function checkComponents(
    ctx: OrgContext,
    list: readonly DashboardComponent[],
    /** A stored component stays editable around, even when one of its fields is gone. */
    stored: readonly DashboardComponent[] = [],
  ): Promise<DashboardComponent[]> {
    return Promise.all(
      list.map(async (item) => {
        const old = stored.find(({ id }) => id === item.id);
        if (old && isDeepStrictEqual(old, item)) return item;
        if (breaksLimits(item) && !(old && breaksLimits(old))) reject("validation");
        const groups = [item.grouping, item.breakdown, item.split].flatMap((group) => group ?? []);
        const checked =
          item.type === "monitor"
            ? item
            : await checkQuery(ctx, item, groups, [item.second, item.size]);
        return {
          ...checked,
          rows: await Promise.all(item.rows.map((row) => checkQuery(ctx, row))),
          ...(await checkParts(ctx, item)),
        };
      }),
    );
  }
  async function checkFilter(ctx: OrgContext, { module, fields }: DashboardWideFilter) {
    if (module === null) return;
    const { customization } = deps;
    // A module that is closed to this person answers like one that is not there.
    if ((await customization.closedModules?.(ctx))?.has(module)) reject("validation");
    const known = await customization.readEffective(ctx.orgId, module).catch((error: unknown) => {
      if (isAppError(error) && error.code === "not_found") return reject("validation");
      throw error;
    });
    const offered = known.fields.filter(
      (field) => field.lifecycle === "active" && isWideFilterField(field),
    );
    if (!fields.every((name) => offered.some((field) => field.apiName === name)))
      reject("validation");
  }
  async function check(ctx: OrgContext, raw: unknown, stored?: Dashboard): Promise<DashboardInput> {
    const input = parse(dashboard, raw) as DashboardInput;
    if (input.filter && !isDeepStrictEqual(input.filter, stored?.filter))
      await checkFilter(ctx, input.filter);
    const selected = input.access === "selected";
    return {
      ...input,
      sharedUsers: selected ? [...new Set(input.sharedUsers)] : [],
      sharedRoles: selected ? [...new Set(input.sharedRoles)] : [],
      components: await checkComponents(ctx, input.components, stored?.components),
    };
  }

  const gone = (before: Dashboard, { components: after }: DashboardInput, moved?: string) =>
    before.components.filter(
      (item) => item.id !== moved && !after.some((component) => component.id === item.id),
    );
  /** What this person deleted or could have deleted, under the ids the dashboards had. */
  async function trash(ctx: OrgContext) {
    await writer(ctx);
    const [found, live] = await Promise.all([
      repo.trash(ctx, DASHBOARD_TRASH_DAYS),
      repo.list(ctx),
    ]);
    const mine = (row: Dashboard) => ctx.role === "admin" || row.createdBy === ctx.userId;
    const readyIds = new Map(
      (
        await Promise.all(
          readyMade.map(async ({ id }) => [
            (await repo.getByIdempotencyKey(ctx, readyKey(id)))?.id,
            id,
          ]),
        )
      ).filter((entry): entry is [string, string] => entry[0] !== undefined),
    );
    return {
      dashboards: found.dashboards.flatMap(({ key: stored, dashboard, ...rest }) => {
        const readyId = readyIds.get(dashboard.id);
        if (readyId) return [{ ...rest, dashboard: { ...dashboard, id: readyId, createdBy: "" } }];
        // One of the ready-made ones this version no longer has.
        return isReadyKey(stored) || !mine(dashboard) ? [] : [{ ...rest, dashboard }];
      }),
      components: found.components.flatMap((item) => {
        const row = live.find(({ id }) => id === item.dashboardId);
        const readyId = readyIds.get(item.dashboardId);
        if (!row || (!readyId && !mine(row))) return [];
        return [{ ...item, dashboardId: readyId ?? item.dashboardId }];
      }),
      storedIds: new Map([...readyIds].map(([stored, id]) => [id, stored])),
    };
  }
  const deleted = async (ctx: OrgContext, id: string) => {
    const { dashboards, storedIds } = await trash(ctx);
    if (!dashboards.some(({ dashboard }) => dashboard.id === id)) return reject("not_found");
    return { storedId: storedIds.get(id) ?? id };
  };
  const deletedComponent = async (ctx: OrgContext, id: string) =>
    (await trash(ctx)).components.find((item) => item.id === id) ?? reject("not_found");

  const port: DashboardPort = {
    list: (ctx) =>
      safe(async () => {
        const [rows, roleId, first] = await Promise.all([
          repo.list(ctx),
          deps.roleOf(ctx),
          Promise.all(readyMade.map((item) => ready(ctx, item))),
        ]);
        const present = first.flatMap((found) => found ?? []);
        const taken = new Set(present.map(({ storedId }) => storedId));
        return [
          ...present.map(({ row }) => row),
          ...rows.filter((row) => !taken.has(row.id) && canReadDashboard(ctx, roleId, row)),
        ];
      }),
    get: (ctx, id) => safe(() => readable(ctx, id)),
    create: (ctx, input, options) =>
      safe(async () => {
        await writer(ctx);
        const k = parse(key, options?.idempotencyKey);
        if (isReadyKey(k)) return reject("validation");
        const previous = await repo.getByIdempotencyKey(ctx, k);
        if (previous) return previous.createdBy === ctx.userId ? previous : reject("conflict");
        return repo.create(ctx, await check(ctx, input), k);
      }),
    update: (ctx, input, options) =>
      safe(async () => {
        await writer(ctx);
        const { id, ...raw } = input;
        const revision = parse(z.number().int().nonnegative(), options?.expectedRevision);
        const first = readyOf(id);
        if (first) {
          const row = await storedReady(ctx, first);
          if (row.revision !== revision) return reject("conflict");
          const audience = { access: "everyone", sharedUsers: [], sharedRoles: [] } as const;
          const changed = await repo.update(
            ctx,
            { ...(await check(ctx, raw, row)), ...audience, id: row.id },
            // The row just made: whoever changes it first at the same moment wins.
            revision || 1,
            { deleted: gone(row, input, options.moved) },
          );
          return { ...changed, id, createdBy: "" };
        }
        const stored = await own(ctx, id);
        return repo.update(ctx, { ...(await check(ctx, raw, stored)), id }, revision, {
          deleted: gone(stored, input, options.moved),
        });
      }),
    trash: (ctx) =>
      safe(async () => {
        const { dashboards, components } = await trash(ctx);
        return { dashboards, components };
      }),
    restore: (ctx, id) =>
      safe(async () => {
        await writer(ctx);
        await repo.restore(ctx, (await deleted(ctx, id)).storedId);
        return null;
      }),
    purge: (ctx, id) =>
      safe(async () => {
        await writer(ctx);
        await repo.purge(ctx, (await deleted(ctx, id)).storedId, DASHBOARD_TRASH_DAYS);
        return null;
      }),
    restoreComponent: (ctx, id) =>
      safe(async () => {
        const { component, dashboardId } = await deletedComponent(ctx, id);
        const first = readyOf(dashboardId);
        const row = first ? await storedReady(ctx, first) : await own(ctx, dashboardId);
        const {
          revision,
          createdBy: _c,
          updatedBy: _u,
          createdAt: _a,
          updatedAt: _t,
          ...old
        } = row;
        if (old.components.length >= MAX_DASHBOARD_COMPONENTS) return reject("conflict");
        const taken = old.components.some((item) => item.id === component.id);
        await repo.update(
          ctx,
          {
            ...old,
            // It comes back as it was, even if one of its fields is gone by now.
            components: [...old.components, taken ? { ...component, id: randomUUID() } : component],
          },
          revision || 1,
          { restored: id },
        );
        return null;
      }),
    purgeComponent: (ctx, id) =>
      safe(async () => {
        await deletedComponent(ctx, id);
        await repo.purgeComponent(ctx, id);
        return null;
      }),
    remove: (ctx, id) =>
      safe(async () => {
        await writer(ctx);
        const first = readyOf(id);
        if (first) await repo.remove(ctx, (await storedReady(ctx, first)).id);
        else {
          await own(ctx, id);
          await repo.remove(ctx, id);
        }
        return null;
      }),
    validateComponents: (ctx, raw) =>
      safe(async () => checkComponents(ctx, parse(components, raw) as DashboardComponent[])),
    validateFilter: (ctx, filter, raw) =>
      safe(async () => {
        const { criteria } = await checkQuery(ctx, {
          // The shared fields are the same in every module.
          module: filter.module ?? "Leads",
          criteria: parse(z.json(), raw) as Criteria,
          measure: { function: "count" },
          dateField: "Created_Time",
        });
        const rows = criteriaRows(criteria);
        if (
          !criteria ||
          rows.length > MAX_COMPONENT_CRITERIA ||
          rows.some((row) => !filter.fields.includes(row.field))
        )
          return reject("validation");
        return criteria;
      }),
    states: (ctx) => safe(() => repo.states(ctx)),
    setFilter: (ctx, id, raw) =>
      safe(async () => {
        const filter = raw === null ? null : (await readable(ctx, id)).filter;
        if (filter === undefined) return reject("validation");
        if (filter === null) await repo.setState(ctx, parse(stateKey, id), { filter: null });
        else {
          const checked = await port.validateFilter(ctx, filter, raw);
          if (!checked.ok) return reject("validation");
          await repo.setState(ctx, parse(stateKey, id), { filter: checked.value });
        }
        return null;
      }),
    setFavorite: (ctx, id, favorite) =>
      safe(async () => {
        await repo.setState(ctx, parse(stateKey, id), {
          favorite: parse(z.boolean(), favorite),
        });
        return null;
      }),
    setFavoriteComponent: (ctx, id, componentId, favorite) =>
      safe(async () => {
        const { components } = await readable(ctx, id);
        if (!components.some((item) => item.id === componentId)) return reject("not_found");
        const state = (await repo.states(ctx)).find((item) => item.dashboardId === id);
        // Of components that are gone nothing has to be remembered.
        const before = (state?.favoriteComponents ?? []).filter(
          (item) => item !== componentId && components.some((component) => component.id === item),
        );
        await repo.setState(ctx, parse(stateKey, id), {
          favoriteComponents: parse(z.boolean(), favorite) ? [...before, componentId] : before,
        });
        return null;
      }),
    setViewed: (ctx, id) =>
      safe(async () => {
        await repo.setState(ctx, parse(stateKey, id), { viewed: true });
        return null;
      }),
    setDefault: (ctx, id, isDefault) =>
      safe(async () => {
        await repo.setState(ctx, parse(stateKey, id), {
          isDefault: parse(z.boolean(), isDefault),
        });
        return null;
      }),
  };
  return port;
}
