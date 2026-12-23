import { parseInput } from "@crm/core/errors";
import type { ModuleApiName } from "@crm/core/records";
import { z } from "zod";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

const body = z.strictObject({ reason: z.string() });

/** Locks one record by hand; the service checks the profile's Lock permission. */
export const POST = apiRoute<{ module: string; recordId: string }>(
  async ({ ctx, params, request }) => {
    const { reason } = parseInput(body, await request.json().catch(() => null));
    const { locking } = getRecordService(ctx);
    const module = params.module as ModuleApiName;
    await locking.lock(module, params.recordId, reason);
    return locking.info(module, params.recordId);
  },
  { permission: { module: REQUEST_MODULE, action: "edit" } },
);
