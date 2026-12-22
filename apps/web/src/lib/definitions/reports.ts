import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { DefinitionResult, ReportInput } from "@crm/core/definitions";
import {
  isRelatedReportModule,
  REPORT_JOIN_LINKS,
  REPORT_MODULES,
  type ReportRelationOption,
  relationOptions,
  reportFieldNames,
  reportModules,
} from "@crm/core/definitions/report-relations";
import { permissionAllows } from "@/lib/access/route-permission";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import type { ReportListItem, ReportResult } from "@/modules/reports/port";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import {
  executeReport,
  listItems,
  type ReportRunOptions,
  type ReportViewer,
} from "@/modules/reports/record-port";
import { reportSchedules } from "@/server/reports/schedules";
import { definitionPorts } from "./ports";

export interface ReportAccess extends ReportViewer {
  canExport: boolean;
  canViewModule(module: string): boolean;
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
  };
}

function unwrap<T>(result: DefinitionResult<T>): T {
  if (!result.ok) throw new Error("Reports unavailable");
  return result.value;
}

export async function listReportItems(ctx: OrgContext): Promise<ReportListItem[]> {
  const { reports } = await definitionPorts();
  const [saved, deleted, states, names, access] = await Promise.all([
    reports.list(ctx).then(unwrap),
    reports.listDeleted(ctx).then(unwrap),
    reports.states(ctx).then(unwrap),
    userNameMap(ctx),
    reportAccess(ctx),
  ]);
  const items = listItems(saved, deleted, states, names, access, access.canViewModule);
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
  const names = [...REPORT_MODULES, ...Object.keys(REPORT_JOIN_LINKS)].filter(canViewModule);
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
  const seen = new Set<string>();
  for (const module of modules)
    for (const { apiName } of (await service.getModule(module)).fields)
      seen.add(`${module} ${apiName}`);
  const hidden = reportFieldNames(input).filter(
    ({ module, field }) => !seen.has(`${module} ${field}`),
  );
  if (!hidden.length) return true;
  const before = storedId ? await (await definitionPorts()).reports.get(ctx, storedId) : null;
  if (!before?.ok) return false;
  const known = new Set(
    reportFieldNames(before.value).map(({ module, field }) => `${module} ${field}`),
  );
  return hidden.every(({ module, field }) => known.has(`${module} ${field}`));
}

const runOptions = async (ctx: OrgContext, limit?: number): Promise<ReportRunOptions> => ({
  ownerNames: await userNameMap(ctx),
  timeZone: (await loadOrganizationFormat(ctx.timeZone)).timeZone,
  userId: ctx.userId,
  canViewModule: (await reportAccess(ctx)).canViewModule,
  ...(limit ? { limit } : {}),
});

/** Runs a draft or a stored definition with the names and time zone of this organization. */
export async function runReportInput(
  ctx: OrgContext,
  input: ReportInput & { id?: string },
  limit?: number,
): Promise<ReportResult> {
  return executeReport(getRecordService(ctx), input, await runOptions(ctx, limit));
}

/** Null when there is no such report; ForbiddenError when one of its modules is closed to this person. */
export async function runStoredReport(
  ctx: OrgContext,
  id: string,
  limit?: number,
): Promise<ReportResult | null> {
  const readyMade = READY_MADE_REPORTS.find((report) => report.id === id);
  const definition = readyMade ? null : await (await definitionPorts()).reports.get(ctx, id);
  if (definition && !definition.ok) {
    if (definition.error.code === "not_found") return null;
    throw new Error("Reports unavailable");
  }
  const input = readyMade?.input ?? definition?.value;
  if (!input) return null;
  if (!readyMade) return runReportInput(ctx, { ...input, id }, limit);
  return executeReport(
    getRecordService(ctx),
    { ...readyMade.input, id },
    await runOptions(ctx, limit),
    readyMade,
  );
}
