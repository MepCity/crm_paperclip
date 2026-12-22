import { listMembers, type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot, listRoleNames } from "@crm/core/access";
import type {
  Dashboard,
  DashboardComponent,
  DashboardPeriod,
  DashboardUserState,
} from "@crm/core/dashboards";
import type { DefinitionResult } from "@crm/core/definitions";
import { getPersistentDashboardPort } from "@crm/core/definitions/runtime";
import { permissionAllows } from "@/lib/access/route-permission";
import { definitionMetadata, definitionPorts } from "@/lib/definitions/ports";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import {
  type ComputeOptions,
  componentRecords,
  computeComponent,
  sharedSource,
} from "@/modules/analytics/compute";
import type {
  DashboardListItem,
  DashboardRun,
  DashboardView,
  RecordsRequest,
  ReportSourceOption,
  ShareSubjects,
} from "@/modules/analytics/port";
import { ORG_OVERVIEW, ORG_OVERVIEW_ID } from "@/modules/analytics/ready-made";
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
    return { favorite: state?.favorite ?? false, isDefault: state?.isDefault ?? false };
  };
  return [
    {
      id: ORG_OVERVIEW_ID,
      name: ORG_OVERVIEW.name,
      folder: "",
      access: "everyone",
      createdBy: null,
      ...personal(ORG_OVERVIEW_ID),
      canEdit: false,
    },
    ...rows.map(
      (row: Dashboard): DashboardListItem => ({
        id: row.id,
        name: row.name,
        folder: row.folder,
        access: row.access,
        createdBy: { id: row.createdBy, name: names.get(row.createdBy) ?? row.createdBy },
        ...personal(row.id),
        canEdit: access.canManage && (ctx.role === "admin" || row.createdBy === ctx.userId),
      }),
    ),
  ];
}

/** Null when there is no such dashboard for this person. */
export async function findDashboard(ctx: OrgContext, id: string): Promise<DashboardView | null> {
  if (id === ORG_OVERVIEW_ID) return { ...ORG_OVERVIEW, id, revision: null };
  const found = await (await dashboardPort()).get(ctx, id);
  if (found.ok) return found.value;
  if (found.error.code === "not_found") return null;
  throw new Error("Dashboards unavailable");
}

async function computeOptions(
  ctx: OrgContext,
  period: DashboardPeriod | null,
): Promise<ComputeOptions> {
  const [ownerNames, format, access] = await Promise.all([
    userNameMap(ctx),
    loadOrganizationFormat(ctx.timeZone),
    dashboardAccess(ctx),
  ]);
  return {
    now: new Date(),
    timeZone: format.timeZone,
    ownerNames,
    period,
    canViewModule: access.canViewModule,
    async report(id) {
      const found = await (await definitionPorts()).reports.get(ctx, id);
      if (found.ok) return found.value;
      if (found.error.code === "not_found") return null;
      throw new Error("Reports unavailable");
    },
  };
}

/** Computed with the permissions of the person who looks, whoever built the dashboard. */
export async function runComponents(
  ctx: OrgContext,
  components: readonly DashboardComponent[],
  period: DashboardPeriod | null,
): Promise<DashboardRun> {
  const options = await computeOptions(ctx, period);
  const source = sharedSource(getRecordService(ctx), components);
  return {
    results: await Promise.all(
      components.map((component) => computeComponent(source, component, options)),
    ),
    updatedAt: options.now.toISOString(),
  };
}

export async function listComponentRecords(
  ctx: OrgContext,
  dashboard: DashboardView,
  request: RecordsRequest,
): Promise<{ component: DashboardComponent; result: ReportResult } | null> {
  const component = dashboard.components.find((item) => item.id === request.component);
  if (!component) return null;
  const options = await computeOptions(
    ctx,
    request.period === undefined ? dashboard.period : request.period,
  );
  const result = await componentRecords(getRecordService(ctx), component, request, options);
  return result && { component, result };
}

export async function shareSubjects(ctx: OrgContext): Promise<ShareSubjects> {
  const [members, roles] = await Promise.all([listMembers(ctx), listRoleNames(ctx)]);
  return {
    users: members
      .filter((member) => member.userId !== ctx.userId)
      .map((member) => ({ id: member.userId, name: member.name })),
    roles,
  };
}

/** Stored reports a component can take its records from. */
export async function reportSources(ctx: OrgContext): Promise<ReportSourceOption[]> {
  const access = await dashboardAccess(ctx);
  if (!access.canUseReports) return [];
  return unwrap(await (await definitionPorts()).reports.list(ctx))
    .filter((report) => access.canViewModule(report.module))
    .map(({ id, name, module }) => ({ id, name, module }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
