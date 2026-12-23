"use server";

import type { OrgContext } from "@crm/core";
import type { DefinitionResult } from "@crm/core/definitions";
import { ForbiddenError, ValidationError } from "@crm/core/errors";
import type { ReportSchedule, ReportScheduleInput } from "@crm/core/report-schedules";
import { requireActionPermission } from "@/lib/access/action-guard";
import { requireOrgContext } from "@/lib/session";
import { reportSchedules } from "@/server/reports/schedules";
import { listReportItems } from "./reports";

const SCHEDULE = {
  allOf: [
    { feature: "reports", action: "manage" },
    { feature: "reports", action: "schedule" },
  ],
} as const;

/** Only someone who may schedule reports and manages this saved report touches its schedule. */
async function guarded<T>(
  ctx: OrgContext,
  reportId: string,
  permission: Promise<void>,
  work: () => Promise<T>,
): Promise<DefinitionResult<T>> {
  try {
    await permission;
    const item = (await listReportItems(ctx)).find((row) => row.id === reportId && !row.deleted);
    if (!item || item.systemFolder !== null || !item.canManage)
      return { ok: false, error: { code: "not_found" } };
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, error: { code: "forbidden" } };
    if (error instanceof ValidationError) return { ok: false, error: { code: "validation" } };
    return { ok: false, error: { code: "unavailable" } };
  }
}

export async function getReportSchedule(orgSlug: string, reportId: string) {
  const ctx = await requireOrgContext(orgSlug);
  return guarded(ctx, reportId, requireActionPermission(ctx, SCHEDULE), () =>
    reportSchedules.get(ctx, reportId),
  );
}

export async function saveReportSchedule(
  orgSlug: string,
  reportId: string,
  input: ReportScheduleInput,
): Promise<DefinitionResult<ReportSchedule | null>> {
  const ctx = await requireOrgContext(orgSlug);
  return guarded(ctx, reportId, requireActionPermission(ctx, SCHEDULE), () =>
    reportSchedules.save(ctx, reportId, input),
  );
}

export async function removeReportSchedule(orgSlug: string, reportId: string) {
  const ctx = await requireOrgContext(orgSlug);
  return guarded(ctx, reportId, requireActionPermission(ctx, SCHEDULE), async () => {
    await reportSchedules.remove(ctx, reportId);
    return null;
  });
}
