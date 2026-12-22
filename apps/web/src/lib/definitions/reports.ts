import { listMembers, type OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { DefinitionResult, ReportInput } from "@crm/core/definitions";
import { ForbiddenError } from "@crm/core/errors";
import { permissionAllows } from "@/lib/access/route-permission";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import type { ReportListItem, ReportResult } from "@/modules/reports/port";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import { executeReport, listItems, type ReportViewer } from "@/modules/reports/record-port";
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

const memberNames = async (ctx: OrgContext) =>
  new Map((await listMembers(ctx)).map((member) => [member.userId, member.name]));

export async function listReportItems(ctx: OrgContext): Promise<ReportListItem[]> {
  const { reports } = await definitionPorts();
  const [saved, deleted, states, names, access] = await Promise.all([
    reports.list(ctx).then(unwrap),
    reports.listDeleted(ctx).then(unwrap),
    reports.states(ctx).then(unwrap),
    memberNames(ctx),
    reportAccess(ctx),
  ]);
  return listItems(saved, deleted, states, names, access, access.canViewModule);
}

/** Runs a draft or a stored definition with the names and time zone of this organization. */
export async function runReportInput(
  ctx: OrgContext,
  input: ReportInput & { id?: string },
  limit?: number,
): Promise<ReportResult> {
  return executeReport(getRecordService(ctx), input, {
    ownerNames: await memberNames(ctx),
    timeZone: (await loadOrganizationFormat()).timeZone,
    ...(limit ? { limit } : {}),
  });
}

/** Null when there is no such report; ForbiddenError when its module is closed to this person. */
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
  if (!(await reportAccess(ctx)).canViewModule(input.module)) throw new ForbiddenError();
  if (!readyMade) return runReportInput(ctx, { ...input, id }, limit);
  return executeReport(
    getRecordService(ctx),
    { ...readyMade.input, id },
    {
      ownerNames: await memberNames(ctx),
      timeZone: (await loadOrganizationFormat()).timeZone,
      ...(limit ? { limit } : {}),
    },
    readyMade,
  );
}
