import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  parse,
  reject,
  reportGroupShape,
  reportMeasureShape,
  safe,
  validateReportDefinition,
} from "../definitions/service";
import { REPORT_CHART_ORDERS, type ReportGroup } from "../definitions/types";
import { isRecordDay } from "../format";
import type { OrgContext } from "../tenancy/types";
import {
  DASHBOARD_ACCESS,
  DASHBOARD_COMPONENT_TYPES,
  DASHBOARD_PERIODS,
  type Dashboard,
  type DashboardComponent,
  type DashboardInput,
  type DashboardMeasure,
  type DashboardPort,
  type DashboardQuery,
  type DashboardRepository,
  isSingleValue,
  MAX_DASHBOARD_COMPONENTS,
} from "./types";

export interface DashboardDependencies {
  repository: DashboardRepository;
  customization: Parameters<typeof validateReportDefinition>[0];
  /** Resolved by server authorization, never from client payloads. */
  canManage(ctx: OrgContext): Promise<boolean>;
  /** The role of the acting person in this organization. */
  roleOf(ctx: OrgContext): Promise<string | null>;
}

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
    breakdown: reportGroupShape.optional(),
    second: reportMeasureShape.optional(),
    width: z.number().int().min(2).max(12),
    height: z.number().int().min(1).max(6),
  })
  .strict()
  .refine((value) =>
    value.type === "monitor"
      ? value.rows.length > 0 && value.grouping === null && value.reportId === null
      : value.rows.length === 0 && isSingleValue(value.type) === (value.grouping === null),
  )
  .refine(
    (value) =>
      (value.type === "cohort") === (value.breakdown !== undefined) &&
      (value.type === "quadrant") === (value.second !== undefined) &&
      // The periods before the shown ones are found by the same date.
      (value.type !== "anomaly" ||
        (value.grouping?.unit !== undefined && value.grouping.field === value.dateField)),
  );
const components = z
  .array(component)
  .max(MAX_DASHBOARD_COMPONENTS)
  .refine((list) => new Set(list.map(({ id }) => id)).size === list.length);
const subjects = z.array(z.string().min(1).max(100)).max(500);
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
  })
  .strict();
const key = z.string().min(1).max(200);
const stateKey = z.string().min(1).max(100);
const isId = (id: string) => z.uuid().safeParse(id).success;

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
  const readable = async (ctx: OrgContext, id: string): Promise<Dashboard> => {
    const row = isId(id) ? await repo.get(ctx, id) : null;
    // Somebody else's private dashboard does not exist for this person.
    return row && canReadDashboard(ctx, await deps.roleOf(ctx), row) ? row : reject("not_found");
  };
  const own = async (ctx: OrgContext, id: string): Promise<Dashboard> => {
    const row = await readable(ctx, id);
    return ctx.role === "admin" || row.createdBy === ctx.userId ? row : reject("forbidden");
  };
  /** The rules of reports: known active fields, fitting comparators and number measures. */
  async function checkQuery<T extends DashboardQuery>(
    ctx: OrgContext,
    value: T,
    grouping: readonly ReportGroup[] = [],
    second?: DashboardMeasure,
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
      aggregates: [value.measure, second].flatMap((measure) =>
        !measure || measure.function === "count" ? [] : [measure],
      ),
      sort: null,
    });
    const criteria =
      checked.criteria && "group" in checked.criteria ? checked.criteria.group[1] : undefined;
    return { ...value, module: checked.module, criteria: criteria ?? null };
  }
  async function checkComponents(
    ctx: OrgContext,
    list: readonly DashboardComponent[],
    /** A stored component stays editable around, even when one of its fields is gone. */
    stored: readonly DashboardComponent[] = [],
  ): Promise<DashboardComponent[]> {
    return Promise.all(
      list.map(async (item) => {
        if (stored.some((old) => old.id === item.id && isDeepStrictEqual(old, item))) return item;
        return {
          ...(item.type === "monitor"
            ? item
            : await checkQuery(
                ctx,
                item,
                [item.grouping, item.breakdown].flatMap((group) => group ?? []),
                item.second,
              )),
          rows: await Promise.all(item.rows.map((row) => checkQuery(ctx, row))),
        };
      }),
    );
  }
  async function check(ctx: OrgContext, raw: unknown, stored?: Dashboard): Promise<DashboardInput> {
    const input = parse(dashboard, raw) as DashboardInput;
    const selected = input.access === "selected";
    return {
      ...input,
      sharedUsers: selected ? [...new Set(input.sharedUsers)] : [],
      sharedRoles: selected ? [...new Set(input.sharedRoles)] : [],
      components: await checkComponents(ctx, input.components, stored?.components),
    };
  }

  return {
    list: (ctx) =>
      safe(async () => {
        const [rows, roleId] = await Promise.all([repo.list(ctx), deps.roleOf(ctx)]);
        return rows.filter((row) => canReadDashboard(ctx, roleId, row));
      }),
    get: (ctx, id) => safe(() => readable(ctx, id)),
    create: (ctx, input, options) =>
      safe(async () => {
        await writer(ctx);
        const k = parse(key, options?.idempotencyKey);
        const previous = await repo.getByIdempotencyKey(ctx, k);
        if (previous) return previous.createdBy === ctx.userId ? previous : reject("conflict");
        return repo.create(ctx, await check(ctx, input), k);
      }),
    update: (ctx, input, options) =>
      safe(async () => {
        await writer(ctx);
        const { id, ...raw } = input;
        const revision = parse(z.number().int().positive(), options?.expectedRevision);
        const stored = await own(ctx, id);
        return repo.update(ctx, { ...(await check(ctx, raw, stored)), id }, revision);
      }),
    remove: (ctx, id) =>
      safe(async () => {
        await writer(ctx);
        await own(ctx, id);
        await repo.remove(ctx, id);
        return null;
      }),
    validateComponents: (ctx, raw) =>
      safe(async () => checkComponents(ctx, parse(components, raw) as DashboardComponent[])),
    states: (ctx) => safe(() => repo.states(ctx)),
    setFavorite: (ctx, id, favorite) =>
      safe(async () => {
        await repo.setState(ctx, parse(stateKey, id), {
          favorite: parse(z.boolean(), favorite),
        });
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
}
