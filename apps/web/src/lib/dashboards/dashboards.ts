import { type OrgContext, userNameMap } from "@crm/core";
import {
  getAccessSnapshot,
  isClosedTeamModule,
  listMemberRoles,
  listRoleNames,
} from "@crm/core/access";
import {
  componentModules,
  DASHBOARD_TRASH_DAYS,
  type Dashboard,
  type DashboardComponent,
  type DashboardPeriod,
  type DashboardUserState,
  type DeletedDashboardComponent,
} from "@crm/core/dashboards";
import type { DefinitionResult } from "@crm/core/definitions";
import { reportModules } from "@crm/core/definitions/report-relations";
import { getPersistentDashboardPort } from "@crm/core/definitions/runtime";
import { zonedDay } from "@crm/core/format";
import { MANAGER_HOME_DASHBOARD } from "@crm/core/home-pages/model";
import { isClosed } from "@crm/core/masking/model";
import { type Criteria, criteriaRows } from "@crm/core/records";
import { recordFieldChanges } from "@crm/core/records/field-changes";
import { compareText } from "@crm/core/text";
import { permissionAllows } from "@/lib/access/route-permission";
import { definitionMetadata, definitionPorts } from "@/lib/definitions/ports";
import { loadUserFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import {
  type ComputeOptions,
  componentRecords,
  computeComponent,
  sharedSource,
} from "@/modules/analytics/compute";
import type {
  ComponentFilters,
  ComponentFilterValue,
  DashboardListItem,
  DashboardRun,
  DashboardView,
  RecordsRequest,
  ReportSourceOption,
  TrashList,
  WideFilterOffer,
} from "@/modules/analytics/port";
import { isReadyDashboard, managerHome, READY_DASHBOARDS } from "@/modules/analytics/ready-made";
import { allOf, derivedDefinition, queriesOf, withCriteria } from "@/modules/analytics/sources";
import type { ReportResult } from "@/modules/reports/port";

export async function dashboardAccess(ctx: OrgContext) {
  const snapshot = await getAccessSnapshot(ctx);
  const admin = snapshot.profileKind === "administrator";
  const { analytics, reports } = snapshot.permissions.features;
  return {
    roleId: snapshot.roleId,
    canManage: admin || analytics.manage,
    canExport: admin || analytics.export,
    canUseReports: admin || reports.view,
    canViewModule: (module: string) => permissionAllows(snapshot, { module, action: "view" }),
  };
}

export function dashboardPort() {
  return getPersistentDashboardPort({
    customization: definitionMetadata(),
    canManage: async (ctx) => (await dashboardAccess(ctx)).canManage,
    roleOf: async (ctx) => (await dashboardAccess(ctx)).roleId,
    readyMade: READY_DASHBOARDS,
  });
}

function unwrap<T>(result: DefinitionResult<T>): T {
  if (!result.ok) throw new Error("Dashboards unavailable");
  return result.value;
}

export async function listDashboards(ctx: OrgContext): Promise<DashboardListItem[]> {
  const port = await dashboardPort();
  const [rows, states, names, access] = await Promise.all([
    port.list(ctx).then(unwrap),
    port.states(ctx).then(unwrap),
    userNameMap(ctx),
    dashboardAccess(ctx),
  ]);
  const personal = (id: string) => {
    const state = states.find((item: DashboardUserState) => item.dashboardId === id);
    return {
      favorite: state?.favorite ?? false,
      isDefault: state?.isDefault ?? false,
      viewedAt: state?.viewedAt ?? null,
      favoriteComponents: state?.favoriteComponents ?? [],
    };
  };
  const person = (id: string) => ({ id, name: names.get(id) ?? id });
  return rows.map((row: Dashboard): DashboardListItem => {
    const ready = isReadyDashboard(row.id);
    return {
      id: row.id,
      name: row.name,
      folder: row.folder,
      access: row.access,
      description: row.description,
      createdBy: ready ? null : person(row.createdBy),
      createdAt: ready ? null : row.createdAt,
      updatedBy: row.updatedBy ? person(row.updatedBy) : null,
      updatedAt: row.updatedBy ? row.updatedAt : null,
      ...personal(row.id),
      canEdit: access.canManage && (ready || ctx.role === "admin" || row.createdBy === ctx.userId),
    };
  });
}

const DAY = 86_400_000;
/** What this person may take back, with the days that are left for it. */
export async function dashboardTrash(ctx: OrgContext): Promise<DefinitionResult<TrashList>> {
  const port = await dashboardPort();
  const [found, live, names, snapshot] = await Promise.all([
    port.trash(ctx),
    port.list(ctx).then(unwrap),
    userNameMap(ctx),
    getAccessSnapshot(ctx),
  ]);
  if (!found.ok) return found;
  const now = Date.now();
  const common = (item: { deletedBy: string | null; deletedAt: string }) => ({
    deletedBy: item.deletedBy && (names.get(item.deletedBy) ?? item.deletedBy),
    daysLeft: Math.max(
      0,
      Math.ceil(DASHBOARD_TRASH_DAYS - (now - Date.parse(item.deletedAt)) / DAY),
    ),
  });
  const known = new Map(live.map((item) => [item.id, item]));
  // As on the dashboard itself: nothing of a team module closed to them.
  const isOpen = ({ dashboardId, component }: DeletedDashboardComponent) =>
    ctx.role === "admin" ||
    known.get(dashboardId)?.createdBy === ctx.userId ||
    !componentModules(component).some((name) => isClosedTeamModule(snapshot, name));
  return {
    ok: true,
    value: {
      dashboards: found.value.dashboards.map((item) => ({
        ...common(item),
        id: item.dashboard.id,
        name: item.dashboard.name,
        description: item.dashboard.description,
        components: item.dashboard.components.length,
        access: item.dashboard.access,
      })),
      components: found.value.components.filter(isOpen).map((item) => ({
        ...common(item),
        id: item.id,
        title: item.component.title,
        type: item.component.type,
        dashboard: { id: item.dashboardId, name: known.get(item.dashboardId)?.name ?? "" },
      })),
    },
  };
}

/** Whoever a dashboard is shared with is not told what it asks of a team module closed to them. */
export async function openComponents(ctx: OrgContext, dashboard: Dashboard): Promise<Dashboard> {
  if (ctx.role === "admin" || dashboard.createdBy === ctx.userId) return dashboard;
  const snapshot = await getAccessSnapshot(ctx);
  const { filter, ...shown } = dashboard;
  return {
    ...shown,
    ...(filter && !(filter.module && isClosedTeamModule(snapshot, filter.module))
      ? { filter }
      : {}),
    components: dashboard.components.filter(
      (component) =>
        !componentModules(component).some((name) => isClosedTeamModule(snapshot, name)),
    ),
  };
}

/** Null when there is no such dashboard for this person. */
export async function findDashboard(ctx: OrgContext, id: string): Promise<DashboardView | null> {
  if (id === MANAGER_HOME_DASHBOARD) {
    const { timeZone } = await loadUserFormat(ctx);
    const today = zonedDay(new Date(), timeZone);
    return { ...managerHome(today, ctx.fiscalYear), id, revision: 0 };
  }
  const found = await (await dashboardPort()).get(ctx, id);
  if (found.ok) return openComponents(ctx, found.value);
  if (found.error.code === "not_found") return null;
  throw new Error("Dashboards unavailable");
}

async function computeOptions(
  ctx: OrgContext,
  period: DashboardPeriod | null,
): Promise<ComputeOptions> {
  const [ownerNames, format, access] = await Promise.all([
    userNameMap(ctx),
    loadUserFormat(ctx),
    dashboardAccess(ctx),
  ]);
  let roles: ReturnType<NonNullable<ComputeOptions["roles"]>> | undefined;
  return {
    now: new Date(),
    changes: (module, field) => recordFieldChanges(ctx, module, field),
    roles() {
      roles ??= Promise.all([listRoleNames(ctx), listMemberRoles(ctx)]).then(
        ([names, members]) => ({
          names: new Map(names.map(({ id, name }) => [id, name])),
          of: new Map(members.map(({ userId, roleId }) => [userId, roleId])),
        }),
      );
      return roles;
    },
    timeZone: format.timeZone,
    fiscalYear: ctx.fiscalYear,
    ownerNames,
    period,
    userId: ctx.userId,
    canViewModule: access.canViewModule,
    async report(id) {
      const found = await (await definitionPorts()).reports.get(ctx, id);
      if (found.ok) return found.value;
      if (found.error.code === "not_found") return null;
      throw new Error("Reports unavailable");
    },
  };
}

/** The fields somebody can ask by: neither hidden from them nor behind a mask they cannot lift. */
export async function readableFields(ctx: OrgContext, module: string) {
  const { fields } = await getRecordService(ctx).getModule(module);
  return fields.filter((field) => !isClosed(field));
}

/**
 * The filters somebody chose while looking, checked like a stored one. Null when a component
 * offers no such filter: a viewer cannot ask for a condition its author did not allow.
 */
export async function checkFilters(
  ctx: OrgContext,
  components: readonly DashboardComponent[],
  filters: unknown,
): Promise<ComponentFilters | null> {
  if (filters === undefined) return {};
  if (typeof filters !== "object" || filters === null) return null;
  const checked: Record<string, ComponentFilterValue> = {};
  const port = await dashboardPort();
  for (const [id, value] of Object.entries(filters)) {
    const component = components.find((item) => item.id === id);
    if (!component?.filter || typeof value !== "object" || value === null) return null;
    const { criteria = null, period } = value as Partial<ComponentFilterValue>;
    if (period !== undefined && component.type !== "anomaly") return null;
    const result = await port.validateComponents(ctx, [
      {
        ...component,
        filter: { ...component.filter, criteria },
        ...(period === undefined ? {} : { period }),
      },
    ]);
    const [found] = result.ok ? result.value : [];
    if (!found?.filter) return null;
    checked[id] = {
      criteria: found.filter.criteria,
      ...(period === undefined ? {} : { period }),
    };
  }
  return checked;
}

/** What narrows a whole dashboard, once it is checked for the person who looks. */
interface WideFilter {
  module: string | null;
  criteria: Criteria;
}
/**
 * What somebody narrows a dashboard by, checked against what its filter offers and what this
 * person may see: a number narrowed by a hidden value would tell the value. Null when it does
 * not fit, undefined when nothing was asked.
 */
export async function checkWideFilter(
  ctx: OrgContext,
  dashboard: DashboardView,
  criteria: unknown,
): Promise<WideFilter | null | undefined> {
  if (criteria === undefined || criteria === null) return undefined;
  const { filter } = dashboard;
  if (!filter) return null;
  const checked = await (await dashboardPort()).validateFilter(ctx, filter, criteria);
  if (!checked.ok) return null;
  if (filter.module !== null && !(await seesFields(ctx, filter.module, checked.value))) return null;
  return { module: filter.module, criteria: checked.value };
}
async function seesFields(ctx: OrgContext, module: string, criteria: Criteria): Promise<boolean> {
  if (!(await dashboardAccess(ctx)).canViewModule(module)) return false;
  const visible = new Set((await readableFields(ctx, module)).map((field) => field.apiName));
  return criteriaRows(criteria).every((row) => visible.has(row.field));
}
/** Components whose numbers all come from records the filter can be asked of. */
async function narrowedBy(
  ctx: OrgContext,
  components: readonly DashboardComponent[],
  wide: WideFilter,
): Promise<ReadonlySet<string>> {
  const modulesOf = (component: DashboardComponent) => [
    // A monitor has no records besides those of its lines.
    ...new Set(
      (component.rows.length ? component.rows : queriesOf(component)).map(({ module }) => module),
    ),
  ];
  const modules = [...new Set(components.flatMap(modulesOf))];
  const fitting = new Set(
    wide.module !== null
      ? [wide.module]
      : (
          await Promise.all(
            modules.map(async (module) =>
              (await seesFields(ctx, module, wide.criteria)) ? [module] : [],
            ),
          )
        ).flat(),
  );
  return new Set(
    components
      .filter((component) => modulesOf(component).every((module) => fitting.has(module)))
      .map(({ id }) => id),
  );
}

/** What the filter of a dashboard offers this person; null: the dashboard has none. */
export async function wideFilterOffer(
  ctx: OrgContext,
  dashboard: DashboardView,
): Promise<Omit<WideFilterOffer, "users"> | null> {
  const { filter } = dashboard;
  if (!filter) return null;
  if (filter.module === null)
    return {
      module: "Leads",
      fields: sharedFields.filter((f) => filter.fields.includes(f.apiName)),
    };
  if (!(await dashboardAccess(ctx)).canViewModule(filter.module))
    return { module: filter.module, fields: [] };
  const fields = await readableFields(ctx, filter.module);
  return {
    module: filter.module,
    fields: fields.filter((field) => filter.fields.includes(field.apiName)),
  };
}
const sharedFields = [
  derivedDefinition("Created_Time", "Created Time", "datetime"),
  derivedDefinition("Modified_Time", "Modified Time", "datetime"),
  derivedDefinition("Owner", "Owner", "ownerlookup"),
];

/** What this person keeps a dashboard narrowed by, as long as it still fits. */
export async function savedWideFilter(
  ctx: OrgContext,
  dashboard: DashboardView,
): Promise<Criteria | null> {
  if (!dashboard.filter) return null;
  const states = unwrap(await (await dashboardPort()).states(ctx));
  const own = states.find(({ dashboardId }) => dashboardId === dashboard.id)?.filter;
  return (await checkWideFilter(ctx, dashboard, own))?.criteria ?? null;
}

/** A component as one person looks at it: their own filter, or else the stored one. */
function seen(
  component: DashboardComponent,
  chosen: ComponentFilterValue | undefined,
  wide: Criteria | null,
) {
  return {
    component: withCriteria(
      component,
      allOf(chosen ? chosen.criteria : component.filter?.criteria, wide),
    ),
    period: chosen?.period,
  };
}

/** Computed with the permissions of the person who looks, whoever built the dashboard. */
export async function runComponents(
  ctx: OrgContext,
  components: readonly DashboardComponent[],
  period: DashboardPeriod | null,
  filters: ComponentFilters = {},
  wide?: WideFilter,
): Promise<DashboardRun> {
  const options = await computeOptions(ctx, period);
  const narrowed = wide && (await narrowedBy(ctx, components, wide));
  const shown = components.map((component) =>
    seen(
      component,
      filters[component.id],
      wide && narrowed?.has(component.id) ? wide.criteria : null,
    ),
  );
  const source = sharedSource(
    getRecordService(ctx),
    shown.map(({ component }) => component),
  );
  return {
    results: await Promise.all(
      shown.map(({ component, period: own }) =>
        computeComponent(source, component, own ? { ...options, period: own } : options),
      ),
    ),
    ...(narrowed
      ? { unfiltered: components.flatMap(({ id }) => (narrowed.has(id) ? [] : [id])) }
      : {}),
    updatedAt: options.now.toISOString(),
  };
}

export async function listComponentRecords(
  ctx: OrgContext,
  dashboard: DashboardView,
  request: RecordsRequest,
): Promise<{ component: DashboardComponent; result: ReportResult } | null> {
  const stored = dashboard.components.find((item) => item.id === request.component);
  if (!stored) return null;
  const filters = await checkFilters(
    ctx,
    [stored],
    request.filter && { [stored.id]: request.filter },
  );
  const wide = await checkWideFilter(ctx, dashboard, request.wide);
  if (!filters || wide === null) return null;
  const { component, period } = seen(
    stored,
    filters[stored.id],
    wide && (await narrowedBy(ctx, [stored], wide)).has(stored.id) ? wide.criteria : null,
  );
  const options = await computeOptions(
    ctx,
    period ?? (request.period === undefined ? dashboard.period : request.period),
  );
  const result = await componentRecords(getRecordService(ctx), component, request, options);
  return result && { component: stored, result };
}

/** Stored reports a component can take its records from. */
export async function reportSources(ctx: OrgContext): Promise<ReportSourceOption[]> {
  const access = await dashboardAccess(ctx);
  if (!access.canUseReports) return [];
  return unwrap(await (await definitionPorts()).reports.list(ctx))
    .filter((report) => !report.joined && reportModules(report).every(access.canViewModule))
    .map(({ id, name, module }) => ({ id, name, module }))
    .sort((a, b) => compareText(a.name, b.name));
}
