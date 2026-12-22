"use server";

import type { DefinitionResult } from "@crm/core/definitions";
import { ForbiddenError, ValidationError } from "@crm/core/errors";
import type { ReportSchedule, ReportScheduleInput } from "@crm/core/report-schedules";
import { requireActionPermission } from "@/lib/access/action-guard";
import { requireOrgContext } from "@/lib/session";
import { reportSchedules } from "@/server/reports/schedules";
import { listReportItems } from "./reports";

/** Only someone who may manage reports and can open this saved report touches its schedule. */
async function guarded<T>(
  orgSlug: string,
  reportId: string,
  work: (ctx: Awaited<ReturnType<typeof requireOrgContext>>) => Promise<T>,
): Promise<DefinitionResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { feature: "reports", action: "manage" });
    const item = (await listReportItems(ctx)).find((row) => row.id === reportId && !row.deleted);
    if (!item || item.systemFolder !== null || !item.canManage)
      return { ok: false, error: { code: "not_found" } };
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, error: { code: "forbidden" } };
    if (error instanceof ValidationError) return { ok: false, error: { code: "validation" } };
    return { ok: false, error: { code: "unavailable" } };
  }
}

export async function getReportSchedule(orgSlug: string, reportId: string) {
  return guarded(orgSlug, reportId, (ctx) => reportSchedules.get(ctx, reportId));
}

export async function saveReportSchedule(
  orgSlug: string,
  reportId: string,
  input: ReportScheduleInput,
): Promise<DefinitionResult<ReportSchedule | null>> {
  return guarded(orgSlug, reportId, (ctx) => reportSchedules.save(ctx, reportId, input));
}

export async function removeReportSchedule(orgSlug: string, reportId: string) {
  return guarded(orgSlug, reportId, async (ctx) => {
    await reportSchedules.remove(ctx, reportId);
    return null;
  });
}
