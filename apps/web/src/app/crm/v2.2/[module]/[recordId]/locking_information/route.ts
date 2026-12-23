import type { ModuleApiName } from "@crm/core/records";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** Whether the record is locked, why, and what the member may still do with it. */
export const GET = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) =>
    getRecordService(ctx).locking.info(params.module as ModuleApiName, params.recordId),
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
