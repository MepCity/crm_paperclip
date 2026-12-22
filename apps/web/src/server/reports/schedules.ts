import { createReportScheduleStore } from "@crm/core/report-schedules";
import { jobQueue } from "@/server/automation/queue";

/** The report schedules of every organization; runs go through the application's job queue. */
export const reportSchedules = createReportScheduleStore({ jobQueue });
