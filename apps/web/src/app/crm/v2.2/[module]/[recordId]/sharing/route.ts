import { parseInput } from "@crm/core/errors";
import type { ModuleApiName } from "@crm/core/records";
import { parseShareInput } from "@crm/core/records/record-shares-input";
import { z } from "zod";
import { REQUEST_MODULE } from "@/lib/access/route-permission";
import { apiRoute } from "@/lib/api/server";
import { shareRecord, sharingInformation } from "@/lib/record-sharing";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string };
const body = z.strictObject({ share: z.unknown(), notify: z.boolean() });

/** Whether the record is shared, and for those who may share it with whom. */
export const GET = apiRoute<Params>(
  async ({ ctx, params }) =>
    sharingInformation(ctx, params.module as ModuleApiName, params.recordId),
  { permission: { module: REQUEST_MODULE, action: "view" } },
);

/** Shares the record with exactly these people; the service checks who may do that. */
export const PUT = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const { share, notify } = parseInput(body, await request.json().catch(() => null));
    return shareRecord(
      ctx,
      params.module as ModuleApiName,
      params.recordId,
      parseShareInput(share),
      notify,
    );
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);

/** Takes the record back from everybody. */
export const DELETE = apiRoute<Params>(
  async ({ ctx, params }) => {
    const module = params.module as ModuleApiName;
    await getRecordService(ctx).sharing.revoke(module, params.recordId);
    return sharingInformation(ctx, module, params.recordId);
  },
  { permission: { module: REQUEST_MODULE, action: "view" } },
);
