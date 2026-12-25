import type { OrgContext } from "@crm/core";
import { JobExecutionError } from "@crm/core/jobs";
import { createReportScheduleStore } from "@crm/core/report-schedules";
import { definitionPorts } from "@/lib/definitions/ports";
import { jobQueue } from "@/server/automation/queue";

/** The report schedules of every organization; runs go through the application's job queue. */
export const reportSchedules = createReportScheduleStore({ jobQueue });

/**
 * A schedule belongs to its saved report, including a joined report as a whole.
 * The current job records delivery status without executing a definition.
 */
export async function isReportOpen(ctx: OrgContext, reportId: string): Promise<boolean> {
  const found = await (await definitionPorts()).reports.get(ctx, reportId);
  // "unavailable" is what the definition store says when its database fails; the run waits then.
  if (!found.ok && found.error.code === "unavailable")
    throw new JobExecutionError({ code: "database_unavailable", retryable: true });
  if (!found.ok && found.error.code !== "not_found") throw new Error("Reports unavailable");
  return found.ok;
}
