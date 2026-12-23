import { isAppError } from "@crm/core/errors";
import { jobOverview } from "@crm/core/jobs";
import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** Waiting and failed background work of the organization, for administrators. */
export const GET = apiRoute(
  async ({ ctx }) => {
    const { counts, failed } = await jobOverview(ctx.orgId);
    const records = getRecordService(ctx);
    /** The record a failure concerns, if it still exists and this user may see it. */
    async function visibleRecord(module?: string, recordId?: string) {
      if (!module || !recordId) return null;
      try {
        await records.get(module, recordId);
        return { module, recordId };
      } catch (error) {
        if (isAppError(error) && error.code === "not_found") return null;
        throw error;
      }
    }
    return {
      counts,
      failed: await Promise.all(
        failed.map(async (job) => ({
          id: job.id,
          kind: job.kind,
          attempts: job.attempts,
          reason: job.lastErrorCode,
          failedAt: new Date(job.finishedAt ?? job.updatedAt).toISOString(),
          record: await visibleRecord(job.payload.moduleRef, job.payload.recordId),
        })),
      ),
    };
  },
  { permission: { admin: "manageAutomation" } },
);
