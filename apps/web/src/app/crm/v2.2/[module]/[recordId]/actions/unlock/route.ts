import type { ModuleApiName } from "@crm/core/records";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** Ends a lock set by hand; the service checks who set it. */
export const POST = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params }) => {
    const { locking } = getRecordService(ctx);
    const module = params.module as ModuleApiName;
    await locking.unlock(module, params.recordId);
    return locking.info(module, params.recordId);
  },
  { permission: { module: REQUEST_MODULE, action: "edit" } },
);
